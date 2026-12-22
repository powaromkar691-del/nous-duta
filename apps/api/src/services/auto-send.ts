import { pool, query } from '../db.js';
import { decrypt } from '../security.js';
import { getGmailClient, flushOAuthTokenWrites } from '../gmail.js';
import { makeReplyRaw } from '../gmail-content.js';
import { evaluateAutoSendPolicy } from '../auto-send-policy.js';

type AutomationSettings = {
  enabled: boolean;
  allowed_recipients: string[];
  allowed_categories: string[];
  daily_limit: number;
};

type DraftRow = {
  id: string;
  original_message_id: string;
  thread_id: string;
  to_email: string;
  from_email: string | null;
  subject: string;
  encrypted_body: string;
  status: string;
  received_at: Date | null;
  label_ids: string[] | null;
  is_inbound: boolean;
  is_bounce: boolean;
  requires_reply: boolean;
  category: string | null;
  encrypted_analysis: string | null;
  message_id_header: string | null;
  references_header: string | null;
};

async function loadPolicy(client: Awaited<ReturnType<typeof pool.connect>>) {
  const [settingsResult, consentResult, connectionResult] = await Promise.all([
    client.query<AutomationSettings>(
      "SELECT enabled,allowed_recipients,allowed_categories,daily_limit FROM sending_automation_settings WHERE id='primary' FOR SHARE"
    ),
    client.query("SELECT accepted_at FROM ai_processing_consents WHERE id='primary' FOR SHARE"),
    client.query("SELECT 1 FROM oauth_connections WHERE id='primary'")
  ]);
  const settings = settingsResult.rows[0];
  return {
    settings: settings ?? {
      enabled: false,
      allowed_recipients: [],
      allowed_categories: [],
      daily_limit: 5
    },
    consentActive: Boolean(consentResult.rows[0]?.accepted_at),
    gmailConnected: Boolean(connectionResult.rowCount)
  };
}

async function loadDraft(client: Awaited<ReturnType<typeof pool.connect>>, id: string) {
  const result = await client.query<DraftRow>(
    `SELECT d.id,d.original_message_id,d.thread_id,d.to_email,e.from_email,d.subject,d.encrypted_body,d.status,
            e.received_at,e.label_ids,e.is_inbound,e.is_bounce,e.requires_reply,e.category,e.encrypted_analysis,
            e.message_id_header,e.references_header
     FROM proposed_drafts d
     JOIN emails e ON e.gmail_message_id=d.original_message_id
     WHERE d.id=$1
     FOR UPDATE OF d,e`,
    [id]
  );
  return result.rows[0];
}

async function getEligibility(client: Awaited<ReturnType<typeof pool.connect>>, draft: DraftRow) {
  const [latest, sentCount] = await Promise.all([
    client.query<{ gmail_message_id: string; is_inbound: boolean }>(
      'SELECT gmail_message_id,is_inbound FROM emails WHERE thread_id=$1 ORDER BY received_at DESC NULLS LAST,gmail_message_id DESC LIMIT 1',
      [draft.thread_id]
    ),
    client.query<{ count: string }>(
      "SELECT COUNT(*) AS count FROM proposed_drafts WHERE (status='sent_automatically' AND sent_at >= NOW() - INTERVAL '24 hours')
          OR (status='send_failed' AND updated_at >= NOW() - INTERVAL '24 hours')"
    )
  ]);
  const analysis = draft.encrypted_analysis
    ? JSON.parse(decrypt(draft.encrypted_analysis)) as { confidence?: number }
    : {};
  return {
    latest: latest.rows[0],
    decisionInput: {
      enabled: false,
      consentActive: false,
      gmailConnected: false,
      allowedRecipients: [] as string[],
      allowedCategories: [] as string[],
      dailyLimit: 5,
      sentLast24Hours: Number(sentCount.rows[0]?.count ?? 0),
      recipient: draft.to_email,
      senderAddress: draft.from_email ?? '',
      category: draft.category ?? '',
      confidence: Number(analysis.confidence ?? 0),
      requiresReply: draft.requires_reply,
      isInbound: draft.is_inbound,
      isLatestUnanswered: latest.rows[0]?.gmail_message_id === draft.original_message_id && Boolean(latest.rows[0]?.is_inbound),
      isBounce: draft.is_bounce,
      labels: Array.isArray(draft.label_ids) ? draft.label_ids : [],
      sourceReceivedAt: draft.received_at
    }
  };
}

/**
 * Called only from runAgent, which already owns advisory lock 97203421.
 * The send reservation is committed before calling Gmail. Ambiguous provider
 * failures are quarantined and are never retried automatically.
 */
export async function tryAutoSendReply(draftId: string): Promise<'sent' | 'skipped' | 'failed'> {
  const client = await pool.connect();
  let transactionOpen = false;
  let sendAttempted = false;

  try {
    await client.query('BEGIN');
    transactionOpen = true;
    const firstPolicy = await loadPolicy(client);
    const firstDraft = await loadDraft(client, draftId);
    if (!firstDraft || firstDraft.status !== 'pending') {
      await client.query('COMMIT');
      transactionOpen = false;
      return 'skipped';
    }
    const firstEligibility = await getEligibility(client, firstDraft);
    const firstDecision = evaluateAutoSendPolicy({
      ...firstEligibility.decisionInput,
      enabled: firstPolicy.settings.enabled,
      consentActive: firstPolicy.consentActive,
      gmailConnected: firstPolicy.gmailConnected,
      allowedRecipients: firstPolicy.settings.allowed_recipients ?? [],
      allowedCategories: firstPolicy.settings.allowed_categories ?? [],
      dailyLimit: firstPolicy.settings.daily_limit
    });
    if (!firstDecision.eligible || !decrypt(firstDraft.encrypted_body).trim()) {
      await client.query('COMMIT');
      transactionOpen = false;
      return 'skipped';
    }

    const reserved = await client.query(
      "UPDATE proposed_drafts SET status='sending',updated_at=NOW() WHERE id=$1 AND status='pending' RETURNING id",
      [draftId]
    );
    if (!reserved.rowCount) {
      await client.query('COMMIT');
      transactionOpen = false;
      return 'skipped';
    }
    await client.query('COMMIT');
    transactionOpen = false;

    // Re-read owner policy and AI consent immediately before the external send.
    await client.query('BEGIN');
    transactionOpen = true;
    const currentPolicy = await loadPolicy(client);
    const draft = await loadDraft(client, draftId);
    if (!draft || draft.status !== 'sending') {
      await client.query('COMMIT');
      transactionOpen = false;
      return 'skipped';
    }
    const eligibility = await getEligibility(client, draft);
    const decision = evaluateAutoSendPolicy({
      ...eligibility.decisionInput,
      enabled: currentPolicy.settings.enabled,
      consentActive: currentPolicy.consentActive,
      gmailConnected: currentPolicy.gmailConnected,
      allowedRecipients: currentPolicy.settings.allowed_recipients ?? [],
      allowedCategories: currentPolicy.settings.allowed_categories ?? [],
      dailyLimit: currentPolicy.settings.daily_limit
    });
    const replyBody = decrypt(draft.encrypted_body);
    if (!decision.eligible || !replyBody.trim()) {
      await client.query(
        "UPDATE proposed_drafts SET status='pending',updated_at=NOW() WHERE id=$1 AND status='sending'",
        [draftId]
      );
      await client.query('COMMIT');
      transactionOpen = false;
      return 'skipped';
    }

    const gmail = await getGmailClient();
    const liveThread = await gmail.users.threads.get({
      userId: 'me',
      id: draft.thread_id,
      format: 'metadata',
      metadataHeaders: ['From', 'Date', 'Subject']
    });
    const liveMessages = liveThread.data.messages ?? [];
    const latestLiveMessage = [...liveMessages].sort(
      (a, b) => (Number(b.internalDate ?? 0) - Number(a.internalDate ?? 0)) || String(b.id ?? '').localeCompare(String(a.id ?? ''))
    )[0];
    if (
      !latestLiveMessage ||
      latestLiveMessage.id !== draft.original_message_id ||
      latestLiveMessage.labelIds?.includes('SENT') ||
      latestLiveMessage.labelIds?.includes('DRAFT')
    ) {
      await client.query(
        "UPDATE proposed_drafts SET status='superseded',updated_at=NOW() WHERE id=$1 AND status='sending'",
        [draftId]
      );
      await client.query(
        'INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
        ['draft.auto_send_blocked_stale_thread', 'draft', draftId, JSON.stringify({ reason: 'gmail_thread_changed' })]
      );
      await client.query('COMMIT');
      transactionOpen = false;
      return 'skipped';
    }

    const raw = makeReplyRaw({
      to: draft.to_email,
      subject: draft.subject,
      body: replyBody,
      messageIdHeader: draft.message_id_header,
      referencesHeader: draft.references_header
    });
    sendAttempted = true;
    const sent = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { threadId: draft.thread_id, raw }
    });
    await flushOAuthTokenWrites();
    await client.query(
      `UPDATE proposed_drafts
       SET status='sent_automatically',gmail_sent_message_id=$1,sent_at=NOW(),updated_at=NOW()
       WHERE id=$2 AND status='sending'`,
      [sent.data.id ?? null, draftId]
    );
    await client.query(
      'INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
      [
        'draft.sent_automatically',
        'draft',
        draftId,
        JSON.stringify({ gmailMessageId: sent.data.id ?? null, category: draft.category, confidenceThreshold: 0.95 })
      ]
    );
    await client.query('COMMIT');
    transactionOpen = false;
    return 'sent';
  } catch (error) {
    if (transactionOpen) {
      await client.query('ROLLBACK').catch(() => undefined);
      transactionOpen = false;
    }
    if (sendAttempted) {
      await query(
        "UPDATE proposed_drafts SET status='send_failed',updated_at=NOW() WHERE id=$1 AND status IN ('sending','pending')",
        [draftId]
      );
      await query(
        'INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
        ['draft.auto_send_requires_reconciliation', 'draft', draftId, JSON.stringify({
          errorType: error instanceof Error ? error.name : 'UnknownError',
          automaticRetry: false
        })]
      );
      console.error('Automatic Gmail send needs owner reconciliation:', error instanceof Error ? error.name : 'UnknownError');
      return 'failed';
    }
    await query(
      "UPDATE proposed_drafts SET status='pending',updated_at=NOW() WHERE id=$1 AND status='sending'",
      [draftId]
    );
    console.error('Automatic reply was not sent:', error instanceof Error ? error.name : 'UnknownError');
    return 'skipped';
  } finally {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    await flushOAuthTokenWrites().catch(() => undefined);
    client.release();
  }
}
