import { google, type gmail_v1 } from 'googleapis';
import { env } from './config.js';
import { query } from './db.js';
import { decrypt, encrypt } from './security.js';

// gmail.compose also permits sending. Automatic sends are exposed only through the server-side, owner-opt-in policy gate; no general send API is provided.
export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose'
];

export function createOAuthClient() {
  return new google.auth.OAuth2(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI);
}

export async function persistOAuthTokens(email: string, tokens: Record<string, unknown>, historyId?: string) {
  const previous = await query<{ email: string; encrypted_tokens: string }>(
    "SELECT email, encrypted_tokens FROM oauth_connections WHERE id='primary'"
  );

  let mergedTokens = tokens;
  const existing = previous.rows[0];
  if (existing?.email.toLowerCase() === email.toLowerCase()) {
    const previousTokens = JSON.parse(decrypt(existing.encrypted_tokens)) as Record<string, unknown>;
    // Google can omit refresh_token when an account has already granted consent.
    // Preserve the existing refresh token for the same mailbox rather than breaking unattended runs.
    mergedTokens = {
      ...previousTokens,
      ...tokens,
      refresh_token: tokens.refresh_token ?? previousTokens.refresh_token
    };
  }

  const encrypted = encrypt(JSON.stringify(mergedTokens));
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

// Token refresh events are asynchronous. Track their writes so a short-lived cron process
// cannot close its database pool before refreshed credentials are safely persisted.
let tokenWriteQueue: Promise<void> = Promise.resolve();
let tokenWriteError: Error | null = null;

export async function flushOAuthTokenWrites() {
  await tokenWriteQueue;
  if (tokenWriteError) {
    const error = tokenWriteError;
    tokenWriteError = null;
    throw error;
  }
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
    credentials = {
      ...credentials,
      ...newTokens,
      refresh_token: newTokens.refresh_token ?? credentials.refresh_token
    };
    const encrypted = encrypt(JSON.stringify(credentials));
    tokenWriteQueue = tokenWriteQueue.then(async () => {
      await query(
        "UPDATE oauth_connections SET encrypted_tokens=$1, updated_at=NOW() WHERE id='primary'",
        [encrypted]
      );
    }).catch((error: unknown) => {
      tokenWriteError = error instanceof Error ? error : new Error('Could not persist refreshed Google OAuth credentials.');
      console.error('Could not persist refreshed Google OAuth credentials.');
    });
  });
  return google.gmail({ version: 'v1', auth });
}

export async function getConnectionSummary() {
  const result = await query<{ email: string; last_synced_at: Date | null; initial_sync_complete: boolean }>(
    "SELECT email,last_synced_at,initial_sync_complete FROM oauth_connections WHERE id='primary'"
  );
  return result.rows[0] ?? null;
}
