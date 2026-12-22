import { Router } from 'express';
import { google } from 'googleapis';
import { env } from '../config.js';
import { query } from '../db.js';
import { createOAuthClient, GMAIL_SCOPES, persistOAuthTokens } from '../gmail.js';
import { randomState, safeStringEqual } from '../security.js';
import { requireAuth } from '../middleware/auth.js';

export const authRouter = Router();

// Dashboard login is intentionally single-user. The password stays in Render secrets, never in the database.
authRouter.get('/api/auth/status', async (req, res) => {
  const connection = await query<{ email: string; last_synced_at: Date | null; initial_sync_complete: boolean }>(
    "SELECT email,last_synced_at,initial_sync_complete FROM oauth_connections WHERE id='primary'"
  );
  res.json({ authenticated: Boolean(req.session.authenticated), gmail: connection.rows[0] ?? null });
});

authRouter.post('/api/auth/login', async (req, res) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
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
  res.clearCookie('nousduta.sid');
  res.json({ ok: true });
});

authRouter.get('/auth/google', requireAuth, async (req, res) => {
  const state = randomState();
  req.session.oauthState = state;
  const oauth = createOAuthClient();
  const url = oauth.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: true,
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
  await query('INSERT INTO audit_logs (action,entity_type,details) VALUES ($1,$2,$3::jsonb)',
    ['gmail.connected', 'integration', JSON.stringify({ email: profile.data.emailAddress })]);
  res.redirect(`${env.APP_BASE_URL}/?gmail=connected`);
});

// Callback URL is fixed in Google Cloud Console: /auth/google/callback
