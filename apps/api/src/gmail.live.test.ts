import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const enabled = process.env.GMAIL_LIVE_TESTS === '1';

describe.skipIf(!enabled)('dedicated live Gmail integration', () => {
  let gmailModule: typeof import('./gmail.js');
  let database: typeof import('./db.js');
  let security: typeof import('./security.js');
  let content: typeof import('./gmail-content.js');
  let syncModule: typeof import('./services/sync.js');
  let oauth: ReturnType<typeof import('./gmail.js')['createOAuthClient']> | undefined;
  let gmail: Awaited<ReturnType<typeof import('./gmail.js')['getGmailClient']>> | undefined;
  let createdDraftIds: string[] = [];
  let createdMessageIds: string[] = [];
  let baselineHistoryId = '';
  let accountEmail = '';
  let refreshToken = '';
  let runId = '';
  let identityVerified = false;

  beforeAll(async () => {
    const required = [
      'GMAIL_TEST_ACCOUNT_EMAIL', 'GMAIL_TEST_PROJECT_ID', 'GMAIL_TEST_CLIENT_ID',
      'GMAIL_TEST_CLIENT_SECRET', 'GMAIL_TEST_REDIRECT_URI', 'GMAIL_TEST_REFRESH_TOKEN', 'GMAIL_TEST_RUN_ID'
    ];
    const missing = required.filter((name) => !process.env[name]);
    if (missing.length) throw new Error('Missing dedicated Gmail test configuration: ' + missing.join(', '));
    if (process.env.GMAIL_TEST_DEDICATED_ACCOUNT !== 'YES' || process.env.GMAIL_TEST_DEDICATED_PROJECT !== 'YES') {
      throw new Error('Explicit dedicated-account and dedicated-project attestations are required.');
    }
    accountEmail = String(process.env.GMAIL_TEST_ACCOUNT_EMAIL).trim().toLowerCase();
    refreshToken = String(process.env.GMAIL_TEST_REFRESH_TOKEN);
    runId = String(process.env.GMAIL_TEST_RUN_ID);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(accountEmail)) throw new Error('GMAIL_TEST_ACCOUNT_EMAIL is invalid.');

    [gmailModule, database, security, content, syncModule] = await Promise.all([
      import('./gmail.js'), import('./db.js'), import('./security.js'),
      import('./gmail-content.js'), import('./services/sync.js')
    ]);

    const emptyState = await database.query(
      `SELECT
        (SELECT COUNT(*)::text FROM oauth_connections) AS oauth,
        (SELECT COUNT(*)::text FROM emails) AS emails,
        (SELECT COUNT(*)::text FROM proposed_drafts) AS drafts,
        (SELECT COUNT(*)::text FROM agent_runs) AS runs,
        (SELECT COUNT(*)::text FROM audit_logs) AS audit,
        (SELECT COUNT(*)::text FROM ai_processing_consents) AS consent,
        (SELECT COUNT(*)::text FROM sending_automation_settings) AS automation`
    );
    const counts = emptyState.rows[0] as Record<string, string>;
    if (Object.values(counts).some((value) => Number(value) !== 0)) {
      throw new Error('The dedicated Gmail integration database must be empty except for schema migrations.');
    }

    oauth = gmailModule.createOAuthClient();
    oauth.setCredentials({ refresh_token: refreshToken });
    const { google } = await import('googleapis');
    gmail = google.gmail({ version: 'v1', auth: oauth });
    const profile = await gmail.users.getProfile({ userId: 'me' });
    const actualEmail = (profile.data.emailAddress ?? '').toLowerCase();
    if (!actualEmail || actualEmail !== accountEmail) {
      throw new Error('The OAuth token does not belong to GMAIL_TEST_ACCOUNT_EMAIL. No Gmail data was changed and its token will not be revoked.');
    }
    identityVerified = true;
    baselineHistoryId = profile.data.historyId ?? '';
    if (!baselineHistoryId) throw new Error('Gmail did not return a starting history cursor.');

    await gmailModule.persistOAuthTokens(accountEmail, { refresh_token: refreshToken }, baselineHistoryId);
    gmail = await gmailModule.getGmailClient();
    await gmail.users.getProfile({ userId: 'me' });
    await gmailModule.flushOAuthTokenWrites();
    const stored = await database.query<{ encrypted_tokens: string }>(
      "SELECT encrypted_tokens FROM oauth_connections WHERE id='primary'"
    );
    expect(stored.rows[0]?.encrypted_tokens).toBeTruthy();
    const credentials = JSON.parse(security.decrypt(stored.rows[0]!.encrypted_tokens)) as Record<string, unknown>;
    expect(credentials.refresh_token).toBe(refreshToken);
    expect(credentials.access_token).toBeTruthy();
  }, 60_000);

  it('builds the application offline OAuth authorization contract', () => {
    expect(oauth).toBeDefined();
    const url = new URL(oauth!.generateAuthUrl({
      access_type: 'offline', prompt: 'consent', scope: gmailModule.GMAIL_SCOPES, state: 'synthetic-live-test-state'
    }));
    expect(url.searchParams.get('client_id')).toBe(process.env.GMAIL_TEST_CLIENT_ID);
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect((url.searchParams.get('scope') ?? '').split(' ')).toEqual(gmailModule.GMAIL_SCOPES);
  });

  it('creates synthetic Gmail Drafts, syncs History API events, and observes draft deletion', async () => {
    expect(gmail).toBeDefined();
    for (let index = 0; index < 2; index += 1) {
      const raw = content.makeReplyRaw({
        to: accountEmail,
        subject: `NOUSDUTA-LIVE-TEST-${runId}-draft-${index + 1}`,
        body: `Synthetic NousDūta integration fixture ${runId} / ${index + 1}. Draft only; no message is sent.`
      });
      const response = await gmail!.users.drafts.create({ userId: 'me', requestBody: { message: { raw } } });
      const draftId = response.data.id;
      const messageId = response.data.message?.id;
      if (!draftId || !messageId) throw new Error('Gmail did not return synthetic draft identifiers.');
      createdDraftIds.push(draftId);
      createdMessageIds.push(messageId);
    }

    await database.query(
      "UPDATE oauth_connections SET history_id=$1,initial_sync_complete=TRUE WHERE id='primary'",
      [baselineHistoryId]
    );
    await syncModule.syncMailbox();
    const synced = await database.query<{ gmail_message_id: string }>(
      'SELECT gmail_message_id FROM emails WHERE gmail_message_id = ANY($1::text[]) ORDER BY gmail_message_id',
      [createdMessageIds]
    );
    expect(synced.rows.map((row) => row.gmail_message_id).sort()).toEqual([...createdMessageIds].sort());

    await gmail!.users.drafts.delete({ userId: 'me', id: createdDraftIds[0]! });
    await syncModule.syncMailbox();
    const remaining = await database.query<{ gmail_message_id: string }>(
      'SELECT gmail_message_id FROM emails WHERE gmail_message_id = ANY($1::text[])',
      [createdMessageIds]
    );
    expect(remaining.rows.map((row) => row.gmail_message_id)).toEqual([createdMessageIds[1]]);
  }, 90_000);

  afterAll(async () => {
    if (gmail) {
      for (const id of createdDraftIds) await gmail.users.drafts.delete({ userId: 'me', id }).catch(() => undefined);
    }
    if (database) {
      if (createdMessageIds.length) await database.query(
        'DELETE FROM emails WHERE gmail_message_id = ANY($1::text[])', [createdMessageIds]
      ).catch(() => undefined);
      await database.query("DELETE FROM oauth_connections WHERE id='primary'").catch(() => undefined);
      await database.query('DELETE FROM audit_logs').catch(() => undefined);
    }
    if (oauth && refreshToken && identityVerified) await oauth.revokeToken(refreshToken).catch(() => undefined);
    if (database) await database.closeDatabase().catch(() => undefined);
  }, 60_000);
});
