import { randomUUID } from 'node:crypto';
import pLimit from 'p-limit';
import { analyzeEmail } from '../ai.js';
import { env } from '../config.js';
import { pool, query } from '../db.js';
import { decrypt, encrypt } from '../security.js';
import { syncMailbox } from './sync.js';
import { notifyOps } from '../ops.js';
import { getAnalysisRetryDelayMs, MAX_ANALYSIS_ATTEMPTS } from '../analysis-retry.js';
import { tryAutoSendReply } from './auto-send.js';

interface PendingEmail {
  gmail_message_id: string;
  thread_id: string;
  from_name: string | null;
  from_email: string | null;
  reply_to_email: string | null;
  to_email: string | null;
  subject: string;
  received_at: Date | null;
  label_ids: string[];
  is_inbound: boolean;
  is_bounce: boolean;
  encrypted_content: string | null;
}

async function analyzePendingEmails(runId: string) {
  const pending = await query<PendingEmail>(
    `SELECT gmail_message_id,thread_id,from_name,from_email,reply_to_email,to_email,subject,received_at,label_ids,is_inbound,is_bounce,encrypted_content
     FROM emails
     WHERE analyzed_at IS NULL
       AND analysis_state IN ('pending','retrying')
       AND (next_analysis_at IS NULL OR next_analysis_at <= NOW())
       AND NOT (label_ids ?| ARRAY['SPAM','TRASH','DRAFT'])
     ORDER BY received_at ASC NULLS LAST
     LIMIT $1`,
    [env.MAX_AI_EMAILS_PER_RUN]
  );

  const limit = pLimit(env.AI_EMAIL_CONCURRENCY);
  const autoSendLimit = pLimit(1); // Serialize sends so the rolling daily cap cannot be exceeded by concurrent analyses.
  let analyzed = 0;
  let draftCount = 0;
  let autoSentCount = 0;
  let autoSendFailures = 0;

  const results = await Promise.allSettled(pending.rows.map((email) => limit(async () => {
    const consent = await query("SELECT accepted_at FROM ai_processing_consents WHERE id='primary'");
    if (!consent.rows[0]?.accepted_at) throw new Error('AI processing consent was revoked during this run.');
    const content = email.encrypted_content
      ? JSON.parse(decrypt(email.encrypted_content)) as { body: string; snippet: string }
      : { body: '', snippet: '' };
    const labels = Array.isArray(email.label_ids) ? email.label_ids : [];
    const analysis = await analyzeEmail({
      from: [email.from_name, email.from_email].filter(Boolean).join(' '),
      to: email.to_email ?? '',
      subject: email.subject,
      date: email.received_at?.toISOString() ?? '',
      labels,
      body: content.body || content.snippet,
      isInbound: email.is_inbound,
      isBounce: email.is_bounce
    });

    const excluded = labels.some((label) => ['SPAM', 'TRASH', 'CATEGORY_PROMOTIONS', 'DRAFT'].includes(label));
    const latestInThread = await query<{ gmail_message_id: string; is_inbound: boolean }>(
      'SELECT gmail_message_id,is_inbound FROM emails WHERE thread_id=$1 ORDER BY received_at DESC NULLS LAST,gmail_message_id DESC LIMIT 1',
      [email.thread_id]
    );
    const isLatestUnansweredMessage =
      latestInThread.rows[0]?.gmail_message_id === email.gmail_message_id &&
      latestInThread.rows[0]?.is_inbound;

    if (!isLatestUnansweredMessage || excluded) {
      analysis.requiresReply = false;
      analysis.suggestedReply = '';
    }

    await query(
      `UPDATE emails SET category=$1,priority=$2,requires_reply=$3,encrypted_analysis=$4,analyzed_at=NOW(),
         analysis_state='completed',next_analysis_at=NULL,last_analysis_error=NULL,updated_at=NOW()
       WHERE gmail_message_id=$5`,
      [analysis.category, analysis.priority, analysis.requiresReply, encrypt(JSON.stringify(analysis)), email.gmail_message_id]
    );

    if (
      analysis.requiresReply &&
      email.is_inbound &&
      isLatestUnansweredMessage &&
      !email.is_bounce &&
      !excluded &&
      analysis.suggestedReply.trim()
    ) {
      // Prefer an explicit Reply-To header. Only fall back to From when Reply-To is absent.
      const recipient = email.reply_to_email || email.from_email;
      if (recipient && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient)) {
        const subject = /^re:/i.test(email.subject) ? email.subject : `Re: ${email.subject}`;
        const inserted = await query(
          `INSERT INTO proposed_drafts (id,original_message_id,thread_id,to_email,subject,encrypted_body,status)
           VALUES ($1,$2,$3,$4,$5,$6,'pending')
           ON CONFLICT (original_message_id) DO NOTHING
           RETURNING id`,
          [randomUUID(), email.gmail_message_id, email.thread_id, recipient, subject, encrypt(analysis.suggestedReply)]
        );
        const createdDraftId = inserted.rows[0]?.id as string | undefined;
        if (inserted.rowCount && createdDraftId) {
          draftCount += 1;
          const sendOutcome = await autoSendLimit(() => tryAutoSendReply(createdDraftId));
          if (sendOutcome === 'sent') autoSentCount += 1;
          if (sendOutcome === 'failed') autoSendFailures += 1;
        }
      }
    }
    analyzed += 1;
  })));

  let deadLettered = 0;
  const errors = results.filter((result) => result.status === 'rejected');
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    if (result?.status !== 'rejected') continue;
    const email = pending.rows[index];
    if (!email) continue;

    // Persist a bounded retry schedule per message. A permanently failing
    // message is moved to a dead-letter state so it cannot starve the queue.
    const attemptResult = await query<{ analysis_attempts: number }>(
      'UPDATE emails SET analysis_attempts=analysis_attempts+1 WHERE gmail_message_id=$1 RETURNING analysis_attempts',
      [email.gmail_message_id]
    );
    const attempt = Number(attemptResult.rows[0]?.analysis_attempts ?? MAX_ANALYSIS_ATTEMPTS);
    const delayMs = getAnalysisRetryDelayMs(attempt);
    const state = delayMs === null ? 'failed' : 'retrying';
    const errorType = result.reason instanceof Error ? result.reason.name : 'UnknownError';
    await query(
      `UPDATE emails
       SET analysis_state=$2,
           next_analysis_at=$3,
           last_analysis_error=$4,
           updated_at=NOW()
       WHERE gmail_message_id=$1`,
      [email.gmail_message_id, state, delayMs === null ? null : new Date(Date.now() + delayMs), errorType]
    );
    if (state === 'failed') deadLettered += 1;
  }

  if (errors.length) {
    // Do not log full rejection objects; provider errors can contain message metadata.
    console.error(`${errors.length} email(s) could not be analysed in run ${runId}; ${deadLettered} moved to the dead-letter queue.`);
  }
  return { analyzed, draftCount, autoSentCount, autoSendFailures, errors: errors.length, batchSize: pending.rows.length, deadLettered };
}

export async function runAgent(triggerType: 'scheduled' | 'manual' = 'scheduled') {
  const lockClient = await pool.connect();
  const lock = await lockClient.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(97203421) AS locked');
  if (!lock.rows[0]?.locked) {
    lockClient.release();
    console.log('A Gmail agent run is already active; skipping this invocation.');
    return { status: 'skipped', synced: 0, analyzed: 0, drafts: 0, errors: 0 };
  }

  const runId = randomUUID();
  try {
    // The global advisory lock proves no other run currently owns the agent.
    // A process killed during a Gmail send leaves an ambiguous outcome. Never resend it;
    // move the stale reservation to reconciliation for owner inspection instead.
    const staleSends = await query(
      \`UPDATE proposed_drafts SET status='send_failed',updated_at=NOW()
       WHERE status='sending' AND updated_at < NOW() - INTERVAL '15 minutes' RETURNING id\`
    );
    if (staleSends.rowCount) {
      await query(
        'INSERT INTO audit_logs (action,entity_type,details) VALUES ($1,$2,$3::jsonb)',
        ['draft.auto_send_stale_requires_reconciliation', 'draft', JSON.stringify({ count: staleSends.rowCount })]
      );
    }

    // Recover rows left running after a container/process was terminated.
    const recovered = await query(
      `UPDATE agent_runs
       SET status='failed',completed_at=COALESCE(completed_at,NOW()),
           error_message=COALESCE(error_message,'Recovered after an interrupted worker process.')
       WHERE status='running' AND started_at < NOW() - INTERVAL '2 hours'`
    );
    if (recovered.rowCount) {
      await notifyOps('agent.run.failed', {
        recoveryCount: recovered.rowCount,
        reason: 'stale_running_records_recovered'
      });
    }

    const [consent, connection] = await Promise.all([
      query("SELECT accepted_at FROM ai_processing_consents WHERE id='primary'"),
      query("SELECT 1 FROM oauth_connections WHERE id='primary'")
    ]);
    // Do not create a run-history row when the account is disconnected or
    // consent has been revoked. This also ensures a cron invocation after
    // account deletion cannot recreate local records.
    if (!consent.rows[0]?.accepted_at || !connection.rowCount) {
      console.log(!connection.rowCount ? 'Agent skipped: Gmail is not connected.' : 'Agent skipped: AI processing consent is not active.');
      return { status: 'skipped', synced: 0, analyzed: 0, drafts: 0, errors: 0 };
    }

    await query(
      "INSERT INTO agent_runs (id,trigger_type,status) VALUES ($1,$2,'running')",
      [runId, triggerType]
    );

    const synced = await syncMailbox();
    const analysis = await analyzePendingEmails(runId);
    const status = analysis.errors > 0 || analysis.autoSendFailures > 0 ? 'partial' : 'succeeded';
    const runWarnings = [
      analysis.errors ? `${analysis.errors} email(s) remain queued for retry.` : '',
      analysis.autoSendFailures ? `${analysis.autoSendFailures} automatic send(s) require owner reconciliation.` : ''
    ].filter(Boolean);

    await query(
      `UPDATE agent_runs
       SET status=$1,completed_at=NOW(),synced_count=$2,analyzed_count=$3,drafts_created=$4,
           error_message=$5
       WHERE id=$6`,
      [
        status,
        synced,
        analysis.analyzed,
        analysis.draftCount,
        runWarnings.length ? runWarnings.join(' ') : null,
        runId
      ]
    );
    await query(
      'INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
      [
        status === 'partial' ? 'agent.run.partial' : 'agent.run.completed',
        'run',
        runId,
        JSON.stringify({
          triggerType,
          synced,
          analyzed: analysis.analyzed,
          drafts: analysis.draftCount,
          errors: analysis.errors,
          batchSize: analysis.batchSize,
          deadLettered: analysis.deadLettered,
          automaticallySent: analysis.autoSentCount,
          automaticSendReconciliationRequired: analysis.autoSendFailures
        })
      ]
    );
    if (status === 'partial') {
      await notifyOps('agent.run.partial', {
        runId,
        synced,
        analyzed: analysis.analyzed,
        errors: analysis.errors,
        batchSize: analysis.batchSize,
        deadLettered: analysis.deadLettered,
        automaticallySent: analysis.autoSentCount,
        automaticSendReconciliationRequired: analysis.autoSendFailures
      });
    }
    return { status, synced, analyzed: analysis.analyzed, drafts: analysis.draftCount, automaticallySent: analysis.autoSentCount, automaticSendFailures: analysis.autoSendFailures, errors: analysis.errors };
  } catch (error) {
    // Provider exceptions can contain message fragments or credential metadata.
    // Persist a safe classification only; the worker log and alert must not include raw payloads.
    const errorType = error instanceof Error ? error.name : 'UnknownError';
    const message = `Agent run failed (${errorType}). Check restricted service logs for diagnostics.`;
    await query(
      "UPDATE agent_runs SET status='failed',completed_at=NOW(),error_message=$1 WHERE id=$2",
      [message.slice(0, 2000), runId]
    );
    await query(
      'INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
      ['agent.run.failed', 'run', runId, JSON.stringify({ triggerType, errorType })]
    );
    await notifyOps('agent.run.failed', { runId, errorType, triggerType });
    throw error;
  } finally {
    try {
      await lockClient.query('SELECT pg_advisory_unlock(97203421)');
    } finally {
      lockClient.release();
    }
  }
}
