import { Router } from 'express';
import { google } from 'googleapis';
import { env } from '../config.js';
import { query } from '../db.js';
import { createOAuthClient, GMAIL_SCOPES, persistOAuthTokens } from '../gmail.js';
import { randomState, safeStringEqual } from '../security.js';
import { requireAuth } from '../middleware/auth.js';

export const authRouter = Router();

async function getAiConsent() {
  const result = await query<{ accepted_at: Date | null; policy_version: string | null }>(
    "SELECT accepted_at,policy_version FROM ai_processing_consents WHERE id='primary'"
  );
  return result.rows[0] ?? null;
}

// The login screen can check whether a session exists, but it must not reveal the mailbox address.
authRouter.get('/api/auth/status', async (req, res) => {
  if (!req.session.authenticated) {
    res.json({ authenticated: false, gmail: null, aiProcessingConsent: false });
    return;
  }
  const [connection, consent] = await Promise.all([
    query<{ email: string; last_synced_at: Date | null; initial_sync_complete: boolean }>(
      "SELECT email,last_synced_at,initial_sync_complete FROM oauth_connections WHERE id='primary'"
    ),
    getAiConsent()
  ]);
  res.json({
    authenticated: true,
    gmail: connection.rows[0] ?? null,
    aiProcessingConsent: Boolean(consent?.accepted_at)
  });
});

authRouter.post('/api/auth/login', async (req, res) => {
  const password = typeof req.body?.password === 'string' && req.body.password.length <= 512 ? req.body.password : '';
  if (!safeStringEqual(password, env.DASHBOARD_PASSWORD)) {
    res.status(401).json({ error: 'Incorrect password.' });
    return;
  }
  await new Promise<void>((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
  req.session.authenticated = true;
  res.json({ authenticated: true });
});

authRouter.post('/api/auth/logout', requireAuth, async (req, res) => {
  await new Promise<void>((resolve, reject) => req.session.destroy((error) => error ? reject(error) : resolve()));
  res.clearCookie('nousduta.sid', { path: '/' });
  res.json({ ok: true });
});

// Email bodies and selected headers are sent to OpenAI for analysis. Record explicit consent
// before the OAuth flow so the user understands this data transfer before connecting Gmail.
authRouter.post('/api/auth/ai-consent', requireAuth, async (req, res) => {
  if (req.body?.accepted !== true) {
    res.status(400).json({ error: 'Explicit acceptance is required.' });
    return;
  }
  await query(
    `INSERT INTO ai_processing_consents (id,accepted_at,policy_version,updated_at)
     VALUES ('primary',NOW(),'2026-12-22',NOW())
     ON CONFLICT (id) DO UPDATE SET accepted_at=NOW(),policy_version='2026-12-22',updated_at=NOW()`
  );
  await query(
    'INSERT INTO audit_logs (action,entity_type,details) VALUES ($1,$2,$3::jsonb)',
    ['privacy.ai_processing_consent.accepted', 'privacy', JSON.stringify({ policyVersion: '2026-12-22' })]
  );
  res.json({ ok: true, accepted: true });
});

authRouter.post('/api/auth/ai-consent/revoke', requireAuth, async (_req, res) => {
  await query("UPDATE ai_processing_consents SET accepted_at=NULL,updated_at=NOW() WHERE id='primary'");
  await query("UPDATE sending_automation_settings SET enabled=FALSE,updated_at=NOW() WHERE id='primary'");
  await query(
    'INSERT INTO audit_logs (action,entity_type) VALUES ($1,$2)',
    ['privacy.ai_processing_consent.revoked', 'privacy']
  );
  res.json({ ok: true, accepted: false, message: 'Future AI processing is disabled. Previously stored mailbox data remains in the database.' });
});

authRouter.get('/auth/google', requireAuth, async (req, res) => {
  const consent = await getAiConsent();
  if (!consent?.accepted_at) {
    res.status(428).send('Before connecting Gmail, confirm that message content and selected headers are sent to OpenAI for analysis.');
    return;
  }

  const state = randomState();
  req.session.oauthState = state;
  const oauth = createOAuthClient();
  const url = oauth.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: GMAIL_SCOPES,
    state
  });
  res.redirect(url);
});

authRouter.get('/auth/google/callback', requireAuth, async (req, res) => {
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const expectedState = req.session.oauthState ?? '';
  delete req.session.oauthState;

  if (!state || !expectedState || !safeStringEqual(state, expectedState)) {
    res.status(400).send('OAuth state verification failed. Return to NousDūta and connect Gmail again.');
    return;
  }
  if (typeof req.query.error === 'string') {
    res.redirect(`${env.APP_BASE_URL}/?gmail=cancelled`);
    return;
  }
  if (typeof req.query.code !== 'string') {
    res.status(400).send('Google did not return an authorization code.');
    return;
  }

  const oauth = createOAuthClient();
  const { tokens } = await oauth.getToken(req.query.code);
  oauth.setCredentials(tokens);
  const gmail = google.gmail({ version: 'v1', auth: oauth });
  const profile = await gmail.users.getProfile({ userId: 'me' });
  if (!profile.data.emailAddress) throw new Error('Google did not return the Gmail account address.');

  await persistOAuthTokens(profile.data.emailAddress, tokens as unknown as Record<string, unknown>, profile.data.historyId ?? undefined);
  await query(
    'INSERT INTO audit_logs (action,entity_type,details) VALUES ($1,$2,$3::jsonb)',
    ['gmail.connected', 'integration', JSON.stringify({ email: profile.data.emailAddress })]
  );
  res.redirect(`${env.APP_BASE_URL}/?gmail=connected`);
});
