import { Router, type Response } from 'express';
import { once } from 'node:events';
import { google } from 'googleapis';
import { z } from 'zod';
import { env } from '../config.js';
import { pool, query } from '../db.js';
import { decrypt, safeStringEqual } from '../security.js';
import { requireAuth } from '../middleware/auth.js';

export const privacyRouter = Router();
privacyRouter.use(requireAuth);

const pageSize = 250;

async function writeChunk(res: Response, chunk: string) {
  if (!res.write(chunk)) await once(res, 'drain');
}

async function writeJsonArray<T>(
  res: Response,
  loadPage: (offset: number) => Promise<T[]>,
  transform: (row: T) => unknown
) {
  await writeChunk(res, '[');
  let offset = 0;
  let first = true;
  while (true) {
    const rows = await loadPage(offset);
    for (const row of rows) {
      if (!first) await writeChunk(res, ',');
      await writeChunk(res, JSON.stringify(transform(row)));
      first = false;
    }
    if (rows.length < pageSize) break;
    offset += rows.length;
  }
  await writeChunk(res, ']');
}

function decodeEncryptedJson(value: string | null | undefined) {
  if (!value) return null;
  try {
    return JSON.parse(decrypt(value));
  } catch {
    return { unavailable: true, reason: 'This record could not be decrypted with the current encryption key.' };
  }
}

privacyRouter.get('/export', async (_req, res) => {
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    // A repeatable-read snapshot prevents rows from being skipped or duplicated
    // while mailbox activity continues during a large export.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transactionOpen = true;
    const [connection, consent, sendingAutomation] = await Promise.all([
      client.query("SELECT email,last_synced_at,initial_sync_complete,connected_at FROM oauth_connections WHERE id='primary'"),
      client.query("SELECT accepted_at,policy_version,updated_at FROM ai_processing_consents WHERE id='primary'"),
      client.query("SELECT enabled,allowed_recipients,allowed_categories,daily_limit,updated_at FROM sending_automation_settings WHERE id='primary'")
    ]);

    res.status(200);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="nousduta-data-export-${new Date().toISOString().slice(0, 10)}.json"`);

    await writeChunk(res, JSON.stringify({
      product: 'NousDūta',
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      note: 'OAuth access and refresh tokens, session cookies, and encryption keys are intentionally excluded.',
      connection: connection.rows[0] ?? null,
      aiProcessingConsent: consent.rows[0] ?? null,
      sendingAutomation: sendingAutomation.rows[0] ?? null
    }).slice(0, -1) + ',"emails":');

    await writeJsonArray(
      res,
      async (offset) => (await client.query<Record<string, unknown>>(
        `SELECT gmail_message_id,thread_id,from_name,from_email,reply_to_email,to_email,subject,
                message_id_header,references_header,received_at,label_ids,is_inbound,is_bounce,
                encrypted_content,encrypted_analysis,category,priority,requires_reply,analyzed_at,created_at,updated_at
         FROM emails ORDER BY gmail_message_id LIMIT $1 OFFSET $2`,
        [pageSize, offset]
      )).rows,
      (row) => {
        const { encrypted_content, encrypted_analysis, ...safe } = row;
        return {
          ...safe,
          content: decodeEncryptedJson(typeof encrypted_content === 'string' ? encrypted_content : null),
          analysis: decodeEncryptedJson(typeof encrypted_analysis === 'string' ? encrypted_analysis : null)
        };
      }
    );

    await writeChunk(res, ',"drafts":');
    await writeJsonArray(
      res,
      async (offset) => (await client.query<Record<string, unknown>>(
        `SELECT id,original_message_id,thread_id,to_email,subject,status,gmail_draft_id,gmail_sent_message_id,sent_at,created_at,updated_at,encrypted_body
         FROM proposed_drafts ORDER BY created_at,id LIMIT $1 OFFSET $2`,
        [pageSize, offset]
      )).rows,
      (row) => {
        const { encrypted_body, ...safe } = row;
        return { ...safe, body: decodeEncryptedJson(typeof encrypted_body === 'string' ? encrypted_body : null) };
      }
    );

    await writeChunk(res, ',"agentRuns":');
    await writeJsonArray(
      res,
      async (offset) => (await client.query<Record<string, unknown>>(
        'SELECT id,trigger_type,status,started_at,completed_at,synced_count,analyzed_count,drafts_created,error_message FROM agent_runs ORDER BY started_at,id LIMIT $1 OFFSET $2',
        [pageSize, offset]
      )).rows,
      (row) => row
    );

    await writeChunk(res, ',"auditLogs":');
    await writeJsonArray(
      res,
      async (offset) => (await client.query<Record<string, unknown>>(
        'SELECT id,action,entity_type,entity_id,details,created_at FROM audit_logs ORDER BY id LIMIT $1 OFFSET $2',
        [pageSize, offset]
      )).rows,
      (row) => row
    );

    await client.query('COMMIT');
    transactionOpen = false;
    // The exported snapshot is already complete and committed. Audit logging is
    // supplementary: its failure must never turn a valid export into truncated JSON.
    try {
      await query(
        'INSERT INTO audit_logs (action,entity_type,details) VALUES ($1,$2,$3::jsonb)',
        ['privacy.data_exported', 'privacy', JSON.stringify({ formatVersion: 1 })]
      );
    } catch (auditError) {
      console.warn(
        'Data export completed, but its audit event could not be written:',
        auditError instanceof Error ? auditError.name : 'UnknownError'
      );
    }
    await writeChunk(res, '}');
    res.end();
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    console.error('Privacy export failed:', error instanceof Error ? error.name : 'UnknownError');
    if (!res.headersSent) res.status(500).json({ error: 'The data export could not be completed.' });
    else res.destroy();
  } finally {
    client.release();
  }
});

const deleteSchema = z.object({
  confirmation: z.literal('DELETE_MY_DATA'),
  password: z.string().min(1).max(512)
});

privacyRouter.post('/delete', async (req, res) => {
  const parsed = deleteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Type DELETE_MY_DATA exactly and provide your workspace password.' });
    return;
  }
  if (!safeStringEqual(parsed.data.password, env.DASHBOARD_PASSWORD)) {
    res.status(403).json({ error: 'Workspace password was not accepted.' });
    return;
  }

  const client = await pool.connect();
  let lockAcquired = false;
  let googleRevoked: boolean | null = null;
  let localDeletionCommitted = false;
  try {
    // Coordinate with the worker's advisory lock. Never erase records while a
    // scheduled/manual run can still sync or write them back.
    const lock = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(97203421) AS locked');
    lockAcquired = Boolean(lock.rows[0]?.locked);
    if (!lockAcquired) {
      res.status(409).json({ error: 'The agent is currently running. Retry data deletion after the active run finishes.' });
      return;
    }

    const stored = await client.query<{ encrypted_tokens: string }>(
      "SELECT encrypted_tokens FROM oauth_connections WHERE id='primary'"
    );
    // Keep the token only in process memory until local deletion commits. This
    // makes local erasure independent of Google network availability.
    let tokenCredentials: ReturnType<typeof JSON.parse> | null = null;
    if (stored.rows[0]?.encrypted_tokens) {
      try {
        const decoded = JSON.parse(decrypt(stored.rows[0].encrypted_tokens));
        if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
          tokenCredentials = decoded;
        } else {
          googleRevoked = false;
          console.warn('Stored Google credentials were invalid; local deletion will continue without a revocation attempt.');
        }
      } catch (error) {
        // Local erasure must not depend on being able to decrypt credentials
        // that are only needed for the optional Google revocation request.
        googleRevoked = false;
        console.warn(
          'Stored Google credentials could not be decrypted; local deletion will continue:',
          error instanceof Error ? error.name : 'UnknownError'
        );
      }
    }

    await client.query('BEGIN');
    await client.query('DELETE FROM emails');
    await client.query('DELETE FROM oauth_connections');
    await client.query('DELETE FROM agent_runs');
    await client.query('DELETE FROM ai_processing_consents');
    await client.query('DELETE FROM sending_automation_settings');
    const sessions = await client.query<{ exists: boolean }>(
      "SELECT to_regclass('public.user_sessions') IS NOT NULL AS exists"
    );
    if (sessions.rows[0]?.exists) await client.query('DELETE FROM user_sessions');
    await client.query('DELETE FROM audit_logs');
    const deletionAudit = await client.query<{ id: string }>(
      `INSERT INTO audit_logs (action,entity_type,details)
       VALUES ('privacy.local_data_deleted','privacy',$1::jsonb)
       RETURNING id`,
      [JSON.stringify({ googleTokenRevocationConfirmed: null, googleTokenRevocationAttempted: Boolean(tokenCredentials), localMailboxDataDeleted: true })]
    );
    await client.query('COMMIT');
    localDeletionCommitted = true;

    // Google token revocation is external and cannot participate in the
    // PostgreSQL transaction. Complete local deletion first, then attempt it.
    if (tokenCredentials) {
      try {
        const oauth = new google.auth.OAuth2(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI);
        oauth.setCredentials(tokenCredentials);
        await oauth.revokeCredentials();
        googleRevoked = true;
      } catch {
        googleRevoked = false;
        console.warn('Google token revocation could not be confirmed after local deletion.');
      }
    }
    if (googleRevoked !== null) {
      try {
        await client.query(
          `UPDATE audit_logs
           SET details=jsonb_set(details,'{googleTokenRevocationConfirmed}',to_jsonb($1::boolean),true)
           WHERE id=$2`,
          [googleRevoked, deletionAudit.rows[0]?.id]
        );
      } catch (auditError) {
        // Local deletion is irreversible at this point. Do not report a false
        // deletion failure merely because the optional audit enrichment failed.
        console.warn(
          'Local data deletion completed, but Google revocation status could not be added to its audit event:',
          auditError instanceof Error ? auditError.name : 'UnknownError'
        );
      }
    }
  } catch (error) {
    if (localDeletionCommitted) {
      // A post-commit failure cannot roll back local deletion. Preserve the
      // successful outcome and surface only an operational warning.
      console.error(
        'Local data deletion was committed; a follow-up operation failed:',
        error instanceof Error ? error.name : 'UnknownError'
      );
    } else {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Local data deletion failed:', error instanceof Error ? error.name : 'UnknownError');
      if (!res.headersSent) res.status(500).json({ error: 'Local data deletion could not be completed. No success was reported.' });
      return;
    }
  } finally {
    if (lockAcquired) await client.query('SELECT pg_advisory_unlock(97203421)').catch(() => undefined);
    client.release();
  }

  await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
  res.clearCookie('nousduta.sid', { path: '/' });
  res.json({
    ok: true,
    googleTokenRevocationConfirmed: googleRevoked,
    message: 'NousDūta local mailbox data, OAuth credentials, draft metadata, run history, consent records and sessions were deleted. Gmail messages and existing Gmail Drafts in Google were not modified.'
  });
});
