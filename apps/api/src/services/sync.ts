import pLimit from 'p-limit';
import type { gmail_v1 } from 'googleapis';
import { env } from '../config.js';
import { query } from '../db.js';
import { getGmailClient } from '../gmail.js';
import { encrypt } from '../security.js';
import { extractBody, getHeader, isBounceMessage, parseAddress } from '../gmail-content.js';

async function saveMessage(gmail: gmail_v1.Gmail, messageId: string): Promise<boolean> {
  const response = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' });
  const message = response.data;
  if (!message.id || !message.threadId) return false;
  const headers = message.payload?.headers;
  const fromHeader = getHeader(headers, 'From');
  const toHeader = getHeader(headers, 'To');
  const from = parseAddress(fromHeader);
  const to = parseAddress(toHeader);
  const subject = getHeader(headers, 'Subject') || '(no subject)';
  const body = extractBody(message.payload);
  const snippet = message.snippet ?? '';
  const labels = message.labelIds ?? [];
  const isInbound = !labels.some((label) => ['SENT', 'DRAFT', 'SPAM', 'TRASH'].includes(label));
  const bounce = isBounceMessage(fromHeader, subject);
  const content = encrypt(JSON.stringify({ body, snippet }));

  await query(
    `INSERT INTO emails (gmail_message_id,thread_id,from_name,from_email,to_email,subject,message_id_header,references_header,received_at,label_ids,is_inbound,encrypted_content,is_bounce,updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,NOW())
     ON CONFLICT (gmail_message_id) DO UPDATE SET thread_id=EXCLUDED.thread_id,from_name=EXCLUDED.from_name,from_email=EXCLUDED.from_email,
       to_email=EXCLUDED.to_email,subject=EXCLUDED.subject,message_id_header=EXCLUDED.message_id_header,references_header=EXCLUDED.references_header,
       received_at=EXCLUDED.received_at,label_ids=EXCLUDED.label_ids,is_inbound=EXCLUDED.is_inbound,encrypted_content=EXCLUDED.encrypted_content,
       encrypted_analysis=NULL,category=NULL,priority=NULL,requires_reply=FALSE,analyzed_at=NULL,
       is_bounce=EXCLUDED.is_bounce,updated_at=NOW()`,
    [message.id, message.threadId, from.name, from.email, to.email, subject, getHeader(headers, 'Message-ID'), getHeader(headers, 'References'),
      message.internalDate ? new Date(Number(message.internalDate)) : null, JSON.stringify(labels), isInbound, content, bounce]
  );
  // A later message in the same thread supersedes older reply suggestions.
  const receivedAt = message.internalDate ? new Date(Number(message.internalDate)) : new Date();
  await query(
    `UPDATE emails SET requires_reply=FALSE,updated_at=NOW()
     WHERE thread_id=$1 AND gmail_message_id<>$2 AND received_at < $3 AND requires_reply=TRUE`,
    [message.threadId, message.id, receivedAt]
  );
  await query(
    `UPDATE proposed_drafts SET status='superseded',updated_at=NOW()
     WHERE status='pending' AND original_message_id IN
       (SELECT gmail_message_id FROM emails WHERE thread_id=$1 AND gmail_message_id<>$2 AND received_at < $3)`,
    [message.threadId, message.id, receivedAt]
  );
  if (!isInbound) {
    await query("UPDATE proposed_drafts SET status='superseded',updated_at=NOW() WHERE original_message_id=$1 AND status='pending'", [message.id]);
  }
  return true;
}

async function fullSync(gmail: gmail_v1.Gmail, state: { full_sync_page_token: string | null; sync_start_history_id: string | null; sync_after_date: string | null }): Promise<number> {
  let pageToken: string | undefined = state.full_sync_page_token ?? undefined;
  let startHistoryId = state.sync_start_history_id;
  let syncAfterDate = state.sync_after_date;
  let count = 0;
  const limit = pLimit(5);
  const maxPerRun = env.MAX_EMAILS_TO_SYNC;

  if (!startHistoryId || !syncAfterDate) {
    const startProfile = !startHistoryId ? await gmail.users.getProfile({ userId: 'me' }) : null;
    startHistoryId = startHistoryId ?? startProfile?.data.historyId ?? null;
    const after = new Date(Date.now() - env.INITIAL_SYNC_DAYS * 24 * 60 * 60 * 1000);
    syncAfterDate = `${after.getUTCFullYear()}/${String(after.getUTCMonth() + 1).padStart(2, '0')}/${String(after.getUTCDate()).padStart(2, '0')}`;
    await query(
      `UPDATE oauth_connections SET sync_start_history_id=$1,sync_after_date=$2,full_sync_page_token=NULL,initial_sync_complete=FALSE,updated_at=NOW() WHERE id='primary'`,
      [startHistoryId, syncAfterDate]
    );
    pageToken = undefined;
  }

  do {
    const remaining = Math.max(1, maxPerRun - count);
    const page = await gmail.users.messages.list({
      userId: 'me', q: `after:${syncAfterDate}`, maxResults: Math.min(100, remaining), pageToken,
      includeSpamTrash: true
    });
    const ids = (page.data.messages ?? []).map((item) => item.id).filter((id): id is string => Boolean(id));
    const outcomes = await Promise.all(ids.map((id) => limit(() => saveMessage(gmail, id))));
    count += outcomes.filter(Boolean).length;
    pageToken = page.data.nextPageToken ?? undefined;
    await query(
      `UPDATE oauth_connections SET full_sync_page_token=$1,updated_at=NOW() WHERE id='primary'`,
      [pageToken ?? null]
    );
    if (count >= maxPerRun && pageToken) break;
  } while (pageToken);

  // Keep the cursor if the initial mailbox scan is larger than the per-run cap.
  if (pageToken) return count;

  if (startHistoryId) {
    try {
      await partialSync(gmail, startHistoryId);
    } catch (error) {
      if ((error as { code?: number }).code !== 404) throw error;
      // A very long full scan can outlive Gmail's history window. Restart the full scan from a fresh cursor.
      const freshProfile = await gmail.users.getProfile({ userId: 'me' });
      await query(
        `UPDATE oauth_connections SET sync_start_history_id=$1,sync_after_date=NULL,full_sync_page_token=NULL,initial_sync_complete=FALSE WHERE id='primary'`,
        [freshProfile.data.historyId ?? null]
      );
      return count;
    }
  } else {
    const profile = await gmail.users.getProfile({ userId: 'me' });
    await query("UPDATE oauth_connections SET history_id=$1,last_synced_at=NOW() WHERE id='primary'", [profile.data.historyId ?? null]);
  }
  await query(
    `UPDATE oauth_connections SET initial_sync_complete=TRUE,sync_start_history_id=NULL,sync_after_date=NULL,full_sync_page_token=NULL,last_synced_at=NOW(),updated_at=NOW() WHERE id='primary'`
  );
  return count;
}

async function partialSync(gmail: gmail_v1.Gmail, startHistoryId: string): Promise<number> {
  let pageToken: string | undefined;
  const changedIds = new Set<string>();
  let latestHistoryId = startHistoryId;
  do {
    const result = await gmail.users.history.list({ userId: 'me', startHistoryId, pageToken });
    latestHistoryId = result.data.historyId ?? latestHistoryId;
    for (const item of result.data.history ?? []) {
      for (const message of item.messages ?? []) if (message.id) changedIds.add(message.id);
      for (const group of item.messagesAdded ?? []) if (group.message?.id) changedIds.add(group.message.id);
      for (const group of item.labelsAdded ?? []) if (group.message?.id) changedIds.add(group.message.id);
      for (const group of item.labelsRemoved ?? []) if (group.message?.id) changedIds.add(group.message.id);
    }
    pageToken = result.data.nextPageToken ?? undefined;
  } while (pageToken);

  const limit = pLimit(5);
  const ids = [...changedIds];
  const results = await Promise.all(ids.map((id) => limit(() => saveMessage(gmail, id).catch((error) => {
    if (error?.code === 404) return false;
    throw error;
  }))));
  // Persist only the history cursor returned by history.list. Do not read a newer
  // profile.historyId here: doing so could skip messages that arrived while this
  // batch was being processed. The next run will safely pick those up.
  await query(
    `UPDATE oauth_connections SET history_id=$1,last_synced_at=NOW(),updated_at=NOW() WHERE id='primary'`,
    [latestHistoryId]
  );
  return results.filter(Boolean).length;
}

export async function syncMailbox(): Promise<number> {
  const connection = await query<{ history_id: string | null; initial_sync_complete: boolean; full_sync_page_token: string | null; sync_start_history_id: string | null; sync_after_date: string | null }>(
    "SELECT history_id,initial_sync_complete,full_sync_page_token,sync_start_history_id,sync_after_date FROM oauth_connections WHERE id='primary'"
  );
  const state = connection.rows[0];
  if (!state) throw new Error('Gmail account is not connected.');
  const gmail = await getGmailClient();
  if (!state.initial_sync_complete || !state.history_id) return fullSync(gmail, state);
  try {
    return await partialSync(gmail, state.history_id);
  } catch (error) {
    // Gmail returns 404 when the supplied historyId is too old; recover with a fresh full sync.
    if ((error as { code?: number }).code === 404) return fullSync(gmail, { full_sync_page_token: null, sync_start_history_id: null, sync_after_date: null });
    throw error;
  }
}
