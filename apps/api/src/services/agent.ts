import { randomUUID } from 'node:crypto';
import pLimit from 'p-limit';
import { analyzeEmail } from '../ai.js';
import { env } from '../config.js';
import { pool, query } from '../db.js';
import { decrypt, encrypt } from '../security.js';
import { syncMailbox } from './sync.js';

interface PendingEmail {
  gmail_message_id: string; thread_id: string; from_name: string | null; from_email: string | null; to_email: string | null;
  subject: string; received_at: Date | null; label_ids: string[]; is_inbound: boolean; is_bounce: boolean; encrypted_content: string | null;
  message_id_header: string | null; references_header: string | null;
}

async function analyzePendingEmails(runId: string) {
  const pending = await query<PendingEmail>(
    `SELECT gmail_message_id,thread_id,from_name,from_email,to_email,subject,received_at,label_ids,is_inbound,is_bounce,
       encrypted_content,message_id_header,references_header
     FROM emails WHERE analyzed_at IS NULL AND NOT (label_ids ?| ARRAY['SPAM','TRASH','DRAFT']) ORDER BY received_at DESC NULLS LAST LIMIT $1`,
    [env.MAX_AI_EMAILS_PER_RUN]
  );
  const limit = pLimit(env.AI_EMAIL_CONCURRENCY);
  let analyzed = 0;
  let draftCount = 0;
  const results = await Promise.allSettled(pending.rows.map((email) => limit(async () => {
    const content = email.encrypted_content ? JSON.parse(decrypt(email.encrypted_content)) as { body: string; snippet: string } : { body: '', snippet: '' };
    const labels = Array.isArray(email.label_ids) ? email.label_ids : [];
    const analysis = await analyzeEmail({
      from: [email.from_name, email.from_email].filter(Boolean).join(' '),
      to: email.to_email ?? '', subject: email.subject,
      date: email.received_at?.toISOString() ?? '', labels, body: content.body || content.snippet,
      isInbound: email.is_inbound, isBounce: email.is_bounce
    });
    const excluded = labels.some((label) => ['SPAM', 'TRASH', 'CATEGORY_PROMOTIONS', 'DRAFT'].includes(label));
    const latestInThread = await query<{ gmail_message_id: string; is_inbound: boolean }>(
      'SELECT gmail_message_id,is_inbound FROM emails WHERE thread_id=$1 ORDER BY received_at DESC NULLS LAST LIMIT 1', [email.thread_id]
    );
    const isLatestUnansweredMessage = latestInThread.rows[0]?.gmail_message_id === email.gmail_message_id && latestInThread.rows[0]?.is_inbound;
    if (!isLatestUnansweredMessage || excluded) {
      analysis.requiresReply = false;
      analysis.suggestedReply = '';
    }
    await query(
      `UPDATE emails SET category=$1,priority=$2,requires_reply=$3,encrypted_analysis=$4,analyzed_at=NOW(),updated_at=NOW() WHERE gmail_message_id=$5`,
      [analysis.category, analysis.priority, analysis.requiresReply, encrypt(JSON.stringify(analysis)), email.gmail_message_id]
    );

    if (analysis.requiresReply && email.is_inbound && isLatestUnansweredMessage && !email.is_bounce && !excluded && analysis.suggestedReply.trim()) {
      const recipient = email.from_email;
      if (recipient && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient)) {
        const subject = /^re:/i.test(email.subject) ? email.subject : `Re: ${email.subject}`;
        const result = await query(
          `INSERT INTO proposed_drafts (id,original_message_id,thread_id,to_email,subject,encrypted_body,status)
           VALUES ($1,$2,$3,$4,$5,$6,'pending') ON CONFLICT (original_message_id) DO NOTHING RETURNING id`,
          [randomUUID(), email.gmail_message_id, email.thread_id, recipient, subject, encrypt(analysis.suggestedReply)]
        );
        if (result.rowCount) draftCount += 1;
      }
    }
    analyzed += 1;
  })));
  const errors = results.filter((result) => result.status === 'rejected');
  if (errors.length) {
    console.error(`${errors.length} email(s) could not be analysed in run ${runId}. First error:`, errors[0]);
  }
  return { analyzed, draftCount, errors: errors.length };
}

export async function runAgent(triggerType: 'scheduled' | 'manual' = 'scheduled') {
  const lockClient = await pool.connect();
  const lock = await lockClient.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(97203421) AS locked');
  if (!lock.rows[0]?.locked) {
    lockClient.release();
    console.log('A Gmail agent run is already active; skipping this invocation.');
    return { status: 'skipped', synced: 0, analyzed: 0, drafts: 0 };
  }

  const runId = randomUUID();
  try {
    await query('INSERT INTO agent_runs (id,trigger_type,status) VALUES ($1,$2,\'running\')', [runId, triggerType]);
    const synced = await syncMailbox();
    const analysis = await analyzePendingEmails(runId);
    await query(
      `UPDATE agent_runs SET status='succeeded',completed_at=NOW(),synced_count=$1,analyzed_count=$2,drafts_created=$3 WHERE id=$4`,
      [synced, analysis.analyzed, analysis.draftCount, runId]
    );
    await query('INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
      ['agent.run.completed', 'run', runId, JSON.stringify({ triggerType, synced, analyzed: analysis.analyzed, drafts: analysis.draftCount, errors: analysis.errors })]);
    return { status: 'succeeded', synced, analyzed: analysis.analyzed, drafts: analysis.draftCount, errors: analysis.errors };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown agent error';
    await query("UPDATE agent_runs SET status='failed',completed_at=NOW(),error_message=$1 WHERE id=$2", [message.slice(0, 2000), runId]);
    await query('INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
      ['agent.run.failed', 'run', runId, JSON.stringify({ triggerType, error: message })]);
    throw error;
  } finally {
    try { await lockClient.query('SELECT pg_advisory_unlock(97203421)'); } finally { lockClient.release(); }
  }
}
