import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config.js';
import { pool, query } from '../db.js';
import { flushOAuthTokenWrites, getConnectionSummary, getGmailClient } from '../gmail.js';
import { makeReplyRaw } from '../gmail-content.js';
import { decrypt, encrypt } from '../security.js';
import { requireAuth } from '../middleware/auth.js';
import { runAgent } from '../services/agent.js';
import { privacyRouter } from './privacy.js';
import { AUTO_SEND_CATEGORIES, AUTO_SEND_MIN_CONFIDENCE, AUTO_SEND_MAX_AGE_HOURS } from '../auto-send-policy.js';

export const apiRouter = Router();
apiRouter.use(requireAuth);
apiRouter.use('/privacy', privacyRouter);

apiRouter.get('/dashboard', async (_req, res) => {
  const [counts, connection, runs, messages, drafts] = await Promise.all([
    query<{ total: string; urgent: string; high: string; awaiting: string; bounces: string }>(
      `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE priority='urgent') AS urgent,
       COUNT(*) FILTER (WHERE priority='high') AS high, COUNT(*) FILTER (WHERE requires_reply=TRUE) AS awaiting,
       COUNT(*) FILTER (WHERE is_bounce=TRUE) AS bounces FROM emails`),
    getConnectionSummary(),
    query('SELECT id,status,trigger_type,started_at,completed_at,synced_count,analyzed_count,drafts_created,error_message FROM agent_runs ORDER BY started_at DESC LIMIT 5'),
    query('SELECT gmail_message_id,from_name,from_email,subject,received_at,category,priority,requires_reply,is_bounce,encrypted_analysis FROM emails ORDER BY received_at DESC NULLS LAST LIMIT 6'),
    query("SELECT COUNT(*) AS count FROM proposed_drafts WHERE status='pending'")
  ]);
  const recentEmails = messages.rows.map((row) => ({
    ...row,
    analysis: row.encrypted_analysis ? JSON.parse(decrypt(row.encrypted_analysis)) : null,
    encrypted_analysis: undefined
  }));
  res.json({
    stats: {
      total: Number(counts.rows[0]?.total ?? 0),
      urgent: Number(counts.rows[0]?.urgent ?? 0),
      high: Number(counts.rows[0]?.high ?? 0),
      awaiting: Number(counts.rows[0]?.awaiting ?? 0),
      bounces: Number(counts.rows[0]?.bounces ?? 0),
      pendingDrafts: Number(drafts.rows[0]?.count ?? 0)
    },
    connection,
    runs: runs.rows,
    recentEmails,
    schedule: { time: '09:00', timezone: env.TIMEZONE, cronUtc: '30 3 * * *', enabled: env.SCHEDULED_JOB_ENABLED }
  });
});

apiRouter.get('/emails', async (req, res) => {
  const requestedLimit = Number(req.query.limit);
  const requestedOffset = Number(req.query.offset);
  const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, Math.trunc(requestedLimit))) : 50;
  const offset = Number.isFinite(requestedOffset) ? Math.min(1_000_000, Math.max(0, Math.trunc(requestedOffset))) : 0;
  const result = await query(
    `SELECT gmail_message_id,thread_id,from_name,from_email,to_email,subject,received_at,label_ids,category,priority,requires_reply,is_bounce,analysis_state,analysis_attempts,last_analysis_error,
       encrypted_content,encrypted_analysis FROM emails ORDER BY received_at DESC NULLS LAST,gmail_message_id DESC LIMIT $1 OFFSET $2`, [limit, offset]
  );
  res.json(result.rows.map((row) => {
    const content = row.encrypted_content ? JSON.parse(decrypt(row.encrypted_content)) : { body: '', snippet: '' };
    const analysis = row.encrypted_analysis ? JSON.parse(decrypt(row.encrypted_analysis)) : null;
    return { ...row, encrypted_content: undefined, encrypted_analysis: undefined, snippet: content.snippet, analysis };
  }));
});

apiRouter.get('/emails/:id', async (req, res) => {
  const result = await query(
    `SELECT gmail_message_id,thread_id,from_name,from_email,to_email,subject,received_at,label_ids,category,priority,requires_reply,is_bounce,analysis_state,analysis_attempts,last_analysis_error,
       encrypted_content,encrypted_analysis FROM emails WHERE gmail_message_id=$1`, [req.params.id]
  );
  const row = result.rows[0];
  if (!row) { res.status(404).json({ error: 'Email not found.' }); return; }
  const content = row.encrypted_content ? JSON.parse(decrypt(row.encrypted_content)) : { body: '', snippet: '' };
  const analysis = row.encrypted_analysis ? JSON.parse(decrypt(row.encrypted_analysis)) : null;
  res.json({ ...row, encrypted_content: undefined, encrypted_analysis: undefined, snippet: content.snippet, body: content.body, analysis });
});

apiRouter.post('/emails/:id/retry-analysis', async (req, res) => {
  const [consent, connection] = await Promise.all([
    query("SELECT accepted_at FROM ai_processing_consents WHERE id='primary'"),
    query("SELECT 1 FROM oauth_connections WHERE id='primary'")
  ]);
  if (!consent.rows[0]?.accepted_at) {
    res.status(403).json({ error: 'AI processing consent is not active.' });
    return;
  }
  if (!connection.rowCount) {
    res.status(409).json({ error: 'Connect Gmail before retrying email analysis.' });
    return;
  }
  const updated = await query(
    `UPDATE emails
     SET analyzed_at=NULL,analysis_attempts=0,analysis_state='pending',
         next_analysis_at=NULL,last_analysis_error=NULL,updated_at=NOW()
     WHERE gmail_message_id=$1 AND analysis_state='failed'
     RETURNING gmail_message_id`,
    [req.params.id]
  );
  if (!updated.rowCount) {
    res.status(404).json({ error: 'No failed analysis was found for this message.' });
    return;
  }
  await query(
    'INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
    ['email.analysis.retry_requested', 'email', req.params.id, JSON.stringify({ resetAttempts: true })]
  );
  res.status(202).json({ accepted: true, message: 'The message has been returned to the analysis queue.' });
  void runAgent('manual').catch((error) =>
    console.error('Manual retry run failed:', error instanceof Error ? error.name : 'UnknownError')
  );
});

apiRouter.get('/drafts', async (_req, res) => {
  const result = await query(
    `SELECT d.id,d.original_message_id,d.thread_id,d.to_email,d.subject,d.status,d.gmail_draft_id,d.gmail_sent_message_id,d.sent_at,d.created_at,
       e.from_name,e.from_email,e.received_at,e.subject AS original_subject,d.encrypted_body
     FROM proposed_drafts d JOIN emails e ON e.gmail_message_id=d.original_message_id
     ORDER BY d.created_at DESC LIMIT 100`
  );
  res.json(result.rows.map((row) => ({ ...row, body: decrypt(row.encrypted_body), encrypted_body: undefined })));
});

const editSchema = z.object({ body: z.string().min(1).max(12000) });
apiRouter.put('/drafts/:id', async (req, res) => {
  const parsed = editSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Draft text must be between 1 and 12,000 characters.' }); return; }
  const result = await query(
    "UPDATE proposed_drafts SET encrypted_body=$1,updated_at=NOW() WHERE id=$2 AND status='pending' RETURNING id",
    [encrypt(parsed.data.body), req.params.id]
  );
  if (!result.rowCount) { res.status(404).json({ error: 'Pending draft not found.' }); return; }
  res.json({ ok: true });
});

apiRouter.post('/drafts/:id/approve', async (req, res) => {
  const client = await pool.connect();
  let lockAcquired = false;
  let transactionOpen = false;
  let draft: {
    id: string;
    original_message_id: string;
    thread_id: string;
    to_email: string;
    subject: string;
    encrypted_body: string;
    message_id_header: string | null;
    references_header: string | null;
  } | undefined;

  try {
    // Serialize mailbox-changing draft creation with agent runs and account deletion.
    const lock = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(97203421) AS locked');
    lockAcquired = Boolean(lock.rows[0]?.locked);
    if (!lockAcquired) {
      res.status(409).json({ error: 'The agent or an account operation is currently running. Retry after it finishes.' });
      return;
    }

    await client.query('BEGIN');
    transactionOpen = true;
    const consent = await client.query(
      "SELECT accepted_at FROM ai_processing_consents WHERE id='primary' FOR SHARE"
    );
    if (!consent.rows[0]?.accepted_at) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      res.status(403).json({ error: 'AI processing consent is not active. Review the privacy notice in Settings before approving a draft.' });
      return;
    }

    const found = await client.query(
      `SELECT d.id,d.original_message_id,d.thread_id,d.to_email,d.subject,d.encrypted_body,d.status,
              e.message_id_header,e.references_header
       FROM proposed_drafts d JOIN emails e ON e.gmail_message_id=d.original_message_id
       WHERE d.id=$1 FOR UPDATE OF d`,
      [req.params.id]
    );
    draft = found.rows[0];
    if (!draft || found.rows[0].status !== 'pending') {
      await client.query('ROLLBACK');
      transactionOpen = false;
      res.status(409).json({ error: 'This draft is no longer awaiting approval.' });
      return;
    }

    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(draft.to_email)) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      res.status(400).json({ error: 'Recipient address is invalid.' });
      return;
    }

    const latest = await client.query(
      'SELECT gmail_message_id,is_inbound FROM emails WHERE thread_id=$1 ORDER BY received_at DESC NULLS LAST,gmail_message_id DESC LIMIT 1',
      [draft.thread_id]
    );
    if (latest.rows[0]?.gmail_message_id !== draft.original_message_id || !latest.rows[0]?.is_inbound) {
      await client.query("UPDATE proposed_drafts SET status='superseded',updated_at=NOW() WHERE id=$1", [draft.id]);
      await client.query('COMMIT');
      transactionOpen = false;
      res.status(409).json({ error: 'A newer message exists in this conversation. This suggestion was marked as superseded.' });
      return;
    }

    await client.query("UPDATE proposed_drafts SET status='creating',updated_at=NOW() WHERE id=$1", [draft.id]);
    await client.query('COMMIT');
    transactionOpen = false;

    // Hold a shared consent-row lock while creating the external Gmail Draft.
    // Consent revocation must wait until this in-flight user-approved operation ends.
    await client.query('BEGIN');
    transactionOpen = true;
    const activeConsent = await client.query(
      "SELECT accepted_at FROM ai_processing_consents WHERE id='primary' FOR SHARE"
    );
    if (!activeConsent.rows[0]?.accepted_at) {
      await client.query("UPDATE proposed_drafts SET status='pending',updated_at=NOW() WHERE id=$1 AND status='creating'", [draft.id]);
      await client.query('COMMIT');
      transactionOpen = false;
      res.status(403).json({ error: 'AI processing consent was revoked. No Gmail draft was created.' });
      return;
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
      (a, b) => Number(b.internalDate ?? 0) - Number(a.internalDate ?? 0)
    )[0];

    if (
      !latestLiveMessage ||
      latestLiveMessage.id !== draft.original_message_id ||
      latestLiveMessage.labelIds?.includes('SENT') ||
      latestLiveMessage.labelIds?.includes('DRAFT')
    ) {
      await client.query("UPDATE proposed_drafts SET status='superseded',updated_at=NOW() WHERE id=$1 AND status='creating'", [draft.id]);
      await client.query('COMMIT');
      transactionOpen = false;
      res.status(409).json({
        error: 'The Gmail conversation has changed since this suggestion was prepared. The suggestion was marked as superseded.'
      });
      return;
    }

    const raw = makeReplyRaw({
      to: draft.to_email,
      subject: draft.subject,
      body: decrypt(draft.encrypted_body),
      messageIdHeader: draft.message_id_header,
      referencesHeader: draft.references_header
    });
    const created = await gmail.users.drafts.create({
      userId: 'me',
      requestBody: { message: { threadId: draft.thread_id, raw } }
    });
    await flushOAuthTokenWrites();
    await client.query(
      "UPDATE proposed_drafts SET status='created_in_gmail',gmail_draft_id=$1,updated_at=NOW() WHERE id=$2 AND status='creating'",
      [created.data.id ?? null, draft.id]
    );
    await client.query(
      'INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
      ['draft.approved_to_gmail', 'draft', draft.id, JSON.stringify({ gmailDraftId: created.data.id })]
    );
    await client.query('COMMIT');
    transactionOpen = false;
    res.json({ ok: true, message: 'Saved to Gmail Drafts. Nothing was sent.' });
  } catch (error) {
    if (transactionOpen) {
      await client.query('ROLLBACK').catch(() => undefined);
      transactionOpen = false;
    }
    if (draft?.id) {
      // A network timeout can occur after Gmail accepted the Draft. Do not retry
      // automatically; mark it for human reconciliation to avoid duplicates.
      await query("UPDATE proposed_drafts SET status='failed',updated_at=NOW() WHERE id=$1 AND status='creating'", [draft.id]);
      await query(
        'INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
        ['draft.approval_requires_reconciliation', 'draft', draft.id, JSON.stringify({ errorType: error instanceof Error ? error.name : 'UnknownError' })]
      );
    }
    throw error;
  } finally {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    if (lockAcquired) await client.query('SELECT pg_advisory_unlock(97203421)').catch(() => undefined);
    client.release();
  }
});

const reconcileSendSchema = z.object({
  resolution: z.enum(['sent', 'not_sent']),
  confirmation: z.literal('I_CHECKED_GMAIL_SENT')
});

apiRouter.post('/drafts/:id/reconcile-send', async (req, res) => {
  const parsed = reconcileSendSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Confirm that you checked Gmail Sent and choose whether the message was sent.' });
    return;
  }
  const client = await pool.connect();
  let lockAcquired = false;
  try {
    const lock = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(97203421) AS locked');
    lockAcquired = Boolean(lock.rows[0]?.locked);
    if (!lockAcquired) {
      res.status(409).json({ error: 'The agent or another mailbox operation is running. Retry after it finishes.' });
      return;
    }
    const found = await client.query<{ id: string }>(
      "SELECT id FROM proposed_drafts WHERE id=$1 AND status='send_failed' FOR UPDATE",
      [req.params.id]
    );
    if (!found.rowCount) {
      res.status(404).json({ error: 'No automatic-send item needs reconciliation.' });
      return;
    }
    if (parsed.data.resolution === 'sent') {
      await client.query(
        "UPDATE proposed_drafts SET status='sent_automatically',sent_at=COALESCE(sent_at,NOW()),updated_at=NOW() WHERE id=$1 AND status='send_failed'",
        [req.params.id]
      );
    } else {
      await client.query(
        "UPDATE proposed_drafts SET status='pending',updated_at=NOW() WHERE id=$1 AND status='send_failed'",
        [req.params.id]
      );
    }
    await client.query(
      'INSERT INTO audit_logs (action,entity_type,entity_id,details) VALUES ($1,$2,$3,$4::jsonb)',
      [
        parsed.data.resolution === 'sent' ? 'draft.auto_send_reconciled_sent' : 'draft.auto_send_reconciled_not_sent',
        'draft',
        req.params.id,
        JSON.stringify({ ownerConfirmedGmailSentCheck: true })
      ]
    );
    res.json({
      ok: true,
      message: parsed.data.resolution === 'sent'
        ? 'Marked as sent after your Gmail Sent verification.'
        : 'Returned to the review queue. It will not be automatically sent again.'
    });
  } finally {
    if (lockAcquired) await client.query('SELECT pg_advisory_unlock(97203421)').catch(() => undefined);
    client.release();
  }
});

apiRouter.post('/drafts/:id/reject', async (req, res) => {
  const result = await query(
    "UPDATE proposed_drafts SET status='rejected',updated_at=NOW() WHERE id=$1 AND status='pending' RETURNING id",
    [req.params.id]
  );
  if (!result.rowCount) { res.status(404).json({ error: 'Pending draft not found.' }); return; }
  await query('INSERT INTO audit_logs (action,entity_type,entity_id) VALUES ($1,$2,$3)', ['draft.rejected', 'draft', req.params.id]);
  res.json({ ok: true });
});

apiRouter.get('/runs', async (_req, res) => {
  const result = await query(
    'SELECT id,trigger_type,status,started_at,completed_at,synced_count,analyzed_count,drafts_created,error_message FROM agent_runs ORDER BY started_at DESC LIMIT 50'
  );
  res.json(result.rows);
});

apiRouter.get('/settings', async (_req, res) => {
  const [connection, consent, automation, sendCount] = await Promise.all([
    getConnectionSummary(),
    query<{ accepted_at: Date | null; policy_version: string | null }>(
      "SELECT accepted_at,policy_version FROM ai_processing_consents WHERE id='primary'"
    ),
    query<{ enabled: boolean; allowed_recipients: string[]; allowed_categories: string[]; daily_limit: number }>(
      "SELECT enabled,allowed_recipients,allowed_categories,daily_limit FROM sending_automation_settings WHERE id='primary'"
    ),
    query<{ count: string }>(
      "SELECT COUNT(*) AS count FROM proposed_drafts WHERE (status='sent_automatically' AND sent_at >= NOW() - INTERVAL '24 hours') OR (status='send_failed' AND updated_at >= NOW() - INTERVAL '24 hours')"
    )
  ]);
  const automationSettings = automation.rows[0] ?? { enabled: false, allowed_recipients: [], allowed_categories: ['personal','work','academic'], daily_limit: 5 };
  res.json({
    connection,
    timezone: env.TIMEZONE,
    scheduledTime: '09:00',
    cronUtc: '30 3 * * *',
    scheduleConfigured: env.SCHEDULED_JOB_ENABLED,
    sendingPolicy: automationSettings.enabled ? 'owner_opt_in' : 'review',
    autoSend: {
      enabled: automationSettings.enabled,
      allowedRecipients: automationSettings.allowed_recipients,
      allowedCategories: automationSettings.allowed_categories,
      dailyLimit: automationSettings.daily_limit,
      sentLast24Hours: Number(sendCount.rows[0]?.count ?? 0),
      minConfidence: AUTO_SEND_MIN_CONFIDENCE,
      maxSourceAgeHours: AUTO_SEND_MAX_AGE_HOURS
    },
    initialSyncDays: env.INITIAL_SYNC_DAYS,
    maxAiEmailsPerRun: env.MAX_AI_EMAILS_PER_RUN,
    aiProcessingConsent: Boolean(consent.rows[0]?.accepted_at),
    aiProcessingConsentAt: consent.rows[0]?.accepted_at ?? null,
    capabilities: { read: true, classify: true, createGmailDraftOnApproval: true, automaticSend: automationSettings.enabled, ownerOptInAutomaticSend: true, mailboxMutation: false, dataExport: true, localDataDeletion: true }
  });
});

const autoSendSettingsSchema = z.object({
  enabled: z.boolean(),
  allowedRecipients: z.array(z.string().max(254)).max(20),
  allowedCategories: z.array(z.enum(AUTO_SEND_CATEGORIES)).max(AUTO_SEND_CATEGORIES.length),
  dailyLimit: z.number().int().min(1).max(20),
  confirmation: z.string().optional()
});

apiRouter.post('/settings/auto-send', async (req, res) => {
  const parsed = autoSendSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide up to 20 valid recipients, approved categories, and a daily limit from 1 to 20.' });
    return;
  }
  const values = parsed.data;
  const normalizedRecipients = values.allowedRecipients.map((address) => address.trim().toLowerCase()).filter(Boolean);
  const recipients = [...new Set(normalizedRecipients)];
  const hasDuplicateRecipients = recipients.length !== normalizedRecipients.length;
  const hasInvalidRecipients = recipients.some((address) => !z.string().email().max(254).safeParse(address).success);
  if (values.enabled && hasDuplicateRecipients) {
    res.status(400).json({ error: 'Recipient addresses must be unique.' });
    return;
  }
  if (values.enabled) {
    if (hasInvalidRecipients) {
      res.status(400).json({ error: 'Every automatic-reply recipient must be a valid email address.' });
      return;
    }
    if (values.confirmation !== 'ENABLE_AUTO_SEND') {
      res.status(400).json({ error: 'Type ENABLE_AUTO_SEND to confirm automatic sending.' });
      return;
    }
    const [consent, connection] = await Promise.all([
      query("SELECT accepted_at FROM ai_processing_consents WHERE id='primary'"),
      query("SELECT 1 FROM oauth_connections WHERE id='primary'")
    ]);
    if (!consent.rows[0]?.accepted_at) {
      res.status(403).json({ error: 'Accept AI processing consent before enabling automatic replies.' });
      return;
    }
    if (!connection.rowCount) {
      res.status(409).json({ error: 'Connect Gmail before enabling automatic replies.' });
      return;
    }
    if (!recipients.length) {
      res.status(400).json({ error: 'Add at least one exact recipient address before enabling automatic replies.' });
      return;
    }
    if (!values.allowedCategories.length) {
      res.status(400).json({ error: 'Select at least one eligible category before enabling automatic replies.' });
      return;
    }
  }

  await query(
    `INSERT INTO sending_automation_settings (id,enabled,allowed_recipients,allowed_categories,daily_limit,updated_at)
     VALUES ('primary',$1,$2::jsonb,$3::jsonb,$4,NOW())
     ON CONFLICT (id) DO UPDATE SET
       enabled=EXCLUDED.enabled,
       allowed_recipients=EXCLUDED.allowed_recipients,
       allowed_categories=EXCLUDED.allowed_categories,
       daily_limit=EXCLUDED.daily_limit,
       updated_at=NOW()`,
    [values.enabled, JSON.stringify(recipients), JSON.stringify(values.allowedCategories), values.dailyLimit]
  );
  await query(
    'INSERT INTO audit_logs (action,entity_type,details) VALUES ($1,$2,$3::jsonb)',
    [
      values.enabled ? 'sending_automation.enabled' : 'sending_automation.disabled',
      'settings',
      JSON.stringify({
        recipientCount: recipients.length,
        categories: values.allowedCategories,
        dailyLimit: values.dailyLimit,
        minConfidence: AUTO_SEND_MIN_CONFIDENCE,
        maxSourceAgeHours: AUTO_SEND_MAX_AGE_HOURS
      })
    ]
  );
  res.json({
    ok: true,
    message: values.enabled
      ? 'Automatic replies enabled for the saved allowlist and limits.'
      : 'Automatic replies disabled. New suggestions will require your review.'
  });
});

apiRouter.post('/agent/run-now', async (_req, res) => {
  res.status(202).json({ accepted: true, message: 'A manual agent run has started on the application service.' });
  void runAgent('manual').catch((error) => console.error('Manual agent run failed:', error instanceof Error ? error.name : 'UnknownError'));
});

apiRouter.get('/activity', async (_req, res) => {
  const result = await query(
    'SELECT id,action,entity_type,entity_id,details,created_at FROM audit_logs ORDER BY created_at DESC LIMIT 100'
  );
  res.json(result.rows);
});

apiRouter.get('/health-detail', async (_req, res) => {
  const [connection, latestRun, queue, failedAnalysis, pendingDrafts, automation] = await Promise.all([
    getConnectionSummary(),
    query('SELECT id,status,started_at,completed_at,error_message FROM agent_runs ORDER BY started_at DESC LIMIT 1'),
    query<{ count: string }>(`SELECT COUNT(*) AS count FROM emails WHERE analyzed_at IS NULL AND analysis_state IN ('pending','retrying') AND (next_analysis_at IS NULL OR next_analysis_at <= NOW())`),
    query<{ count: string }>("SELECT COUNT(*) AS count FROM emails WHERE analysis_state='failed'"),
    query<{ count: string }>("SELECT COUNT(*) AS count FROM proposed_drafts WHERE status='pending'"),
    query<{ enabled: boolean }>("SELECT enabled FROM sending_automation_settings WHERE id='primary'")
  ]);
  res.json({
    ok: true,
    database: 'connected',
    gmailConnected: Boolean(connection),
    initialSyncComplete: Boolean(connection?.initial_sync_complete),
    lastSyncAt: connection?.last_synced_at ?? null,
    latestRun: latestRun.rows[0] ?? null,
    queuedForAnalysis: Number(queue.rows[0]?.count ?? 0),
    failedAnalysis: Number(failedAnalysis.rows[0]?.count ?? 0),
    pendingDrafts: Number(pendingDrafts.rows[0]?.count ?? 0),
    scheduleEnabled: env.SCHEDULED_JOB_ENABLED,
    scheduledTime: '09:00',
    timezone: env.TIMEZONE,
    sendingPolicy: automation.rows[0]?.enabled ? 'owner-opt-in' : 'review-only'
  });
});
