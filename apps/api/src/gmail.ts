import { google, type gmail_v1 } from 'googleapis';
import { env } from './config.js';
import { query } from './db.js';
import { decrypt, encrypt } from './security.js';

export const GMAIL_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose'
];

export function createOAuthClient() {
  return new google.auth.OAuth2(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI);
}

export async function persistOAuthTokens(email: string, tokens: Record<string, unknown>, historyId?: string) {
  const encrypted = encrypt(JSON.stringify(tokens));
  await query(
    `INSERT INTO oauth_connections (id,email,encrypted_tokens,history_id,connected_at,updated_at)
     VALUES ('primary',$1,$2,$3,NOW(),NOW())
     ON CONFLICT (id) DO UPDATE SET
       email=EXCLUDED.email,
       encrypted_tokens=EXCLUDED.encrypted_tokens,
       history_id=CASE WHEN oauth_connections.email IS DISTINCT FROM EXCLUDED.email THEN EXCLUDED.history_id ELSE oauth_connections.history_id END,
       sync_start_history_id=CASE WHEN oauth_connections.email IS DISTINCT FROM EXCLUDED.email THEN NULL ELSE oauth_connections.sync_start_history_id END,
       sync_after_date=CASE WHEN oauth_connections.email IS DISTINCT FROM EXCLUDED.email THEN NULL ELSE oauth_connections.sync_after_date END,
       full_sync_page_token=CASE WHEN oauth_connections.email IS DISTINCT FROM EXCLUDED.email THEN NULL ELSE oauth_connections.full_sync_page_token END,
       initial_sync_complete=CASE WHEN oauth_connections.email IS DISTINCT FROM EXCLUDED.email THEN FALSE ELSE oauth_connections.initial_sync_complete END,
       last_synced_at=CASE WHEN oauth_connections.email IS DISTINCT FROM EXCLUDED.email THEN NULL ELSE oauth_connections.last_synced_at END,
       updated_at=NOW()`,
    [email, encrypted, historyId ?? null]
  );
}

export async function getGmailClient(): Promise<gmail_v1.Gmail> {
  const result = await query<{ email: string; encrypted_tokens: string }>(
    "SELECT email, encrypted_tokens FROM oauth_connections WHERE id='primary'"
  );
  const connection = result.rows[0];
  if (!connection) throw new Error('Gmail is not connected. Connect Gmail from the dashboard first.');

  let credentials = JSON.parse(decrypt(connection.encrypted_tokens)) as Parameters<ReturnType<typeof createOAuthClient>['setCredentials']>[0];
  const auth = createOAuthClient();
  auth.setCredentials(credentials);
  auth.on('tokens', (newTokens) => {
    credentials = { ...credentials, ...newTokens };
    void query(
      "UPDATE oauth_connections SET encrypted_tokens=$1, updated_at=NOW() WHERE id='primary'",
      [encrypt(JSON.stringify(credentials))]
    ).catch((error) => console.error('Could not persist refreshed Google OAuth token:', error));
  });
  return google.gmail({ version: 'v1', auth });
}

export async function getConnectionSummary() {
  const result = await query<{ email: string; last_synced_at: Date | null; initial_sync_complete: boolean }>(
    "SELECT email,last_synced_at,initial_sync_complete FROM oauth_connections WHERE id='primary'"
  );
  return result.rows[0] ?? null;
}
