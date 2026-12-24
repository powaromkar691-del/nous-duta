import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { decryptWithKey, encryptWithKey } from '../apps/api/dist/crypto-envelope.js';

const { Client } = pg;
const databaseUrl = process.env.DATABASE_URL;
const currentKey = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY ?? '', 'base64');
const nextKey = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY_NEXT ?? '', 'base64');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(databaseUrl, 'DATABASE_URL is required for the disposable database rehearsal.');
assert(currentKey.length === 32, 'TOKEN_ENCRYPTION_KEY must contain 32 bytes.');
assert(nextKey.length === 32, 'TOKEN_ENCRYPTION_KEY_NEXT must contain 32 bytes.');
assert(!currentKey.equals(nextKey), 'The rehearsal keys must be different.');

const marker = randomUUID();
const fixture = {
  email: `rotation-${marker}@example.test`,
  messageId: `rotation-${marker}`,
  threadId: `thread-${marker}`,
  draftId: randomUUID(),
  tokens: JSON.stringify({ access_token: `access-${marker}`, refresh_token: `refresh-${marker}` }),
  body: JSON.stringify({ body: `Synthetic encrypted body ${marker}`, snippet: 'CI fixture only' }),
  analysis: JSON.stringify({ summary: `Synthetic analysis ${marker}`, actionItems: [] }),
  draft: `Synthetic proposed reply ${marker}`
};

async function withClient(url, fn) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

await withClient(databaseUrl, async (client) => {
  await client.query(
    'INSERT INTO oauth_connections (id,email,encrypted_tokens) VALUES ($1,$2,$3)',
    ['primary', fixture.email, encryptWithKey(fixture.tokens, currentKey)]
  );
  await client.query(
    'INSERT INTO emails (gmail_message_id,thread_id,subject,encrypted_content,encrypted_analysis) VALUES ($1,$2,$3,$4,$5)',
    [
      fixture.messageId,
      fixture.threadId,
      'Synthetic CI key-rotation message',
      encryptWithKey(fixture.body, currentKey),
      encryptWithKey(fixture.analysis, currentKey)
    ]
  );
  await client.query(
    'INSERT INTO proposed_drafts (id,original_message_id,thread_id,to_email,subject,encrypted_body) VALUES ($1,$2,$3,$4,$5,$6)',
    [
      fixture.draftId,
      fixture.messageId,
      fixture.threadId,
      'recipient@example.test',
      'Synthetic CI key-rotation draft',
      encryptWithKey(fixture.draft, currentKey)
    ]
  );
});

const rotation = spawnSync(
  process.execPath,
  ['apps/api/dist/rotate-encryption-key.js'],
  { cwd: process.cwd(), env: process.env, encoding: 'utf8', timeout: 120_000 }
);
if (rotation.stdout) process.stdout.write(rotation.stdout);
if (rotation.stderr) process.stderr.write(rotation.stderr);
assert(rotation.status === 0, `Encryption-key rotation process failed (exit ${rotation.status}).`);

const rotatedRows = await withClient(databaseUrl, async (client) => {
  const token = await client.query('SELECT encrypted_tokens FROM oauth_connections WHERE id=$1', ['primary']);
  const email = await client.query(
    'SELECT encrypted_content,encrypted_analysis FROM emails WHERE gmail_message_id=$1',
    [fixture.messageId]
  );
  const draft = await client.query('SELECT encrypted_body FROM proposed_drafts WHERE id=$1', [fixture.draftId]);
  assert(token.rowCount === 1 && email.rowCount === 1 && draft.rowCount === 1, 'Rotation did not preserve every fixture row.');
  const values = {
    tokens: token.rows[0].encrypted_tokens,
    body: email.rows[0].encrypted_content,
    analysis: email.rows[0].encrypted_analysis,
    draft: draft.rows[0].encrypted_body
  };
  assert(decryptWithKey(values.tokens, nextKey) === fixture.tokens, 'OAuth token fixture did not decrypt with the new key.');
  assert(decryptWithKey(values.body, nextKey) === fixture.body, 'Email body fixture did not decrypt with the new key.');
  assert(decryptWithKey(values.analysis, nextKey) === fixture.analysis, 'Email analysis fixture did not decrypt with the new key.');
  assert(decryptWithKey(values.draft, nextKey) === fixture.draft, 'Draft fixture did not decrypt with the new key.');
  for (const value of Object.values(values)) {
    let oldKeyRejected = false;
    try { decryptWithKey(value, currentKey); } catch { oldKeyRejected = true; }
    assert(oldKeyRejected, 'A rotated ciphertext was still decryptable with the previous key.');
  }
  return values;
});

const backupPath = join(tmpdir(), `nousduta-ci-${marker}.dump`);
const dockerDumpPath = '/tmp/nousduta-ci-backup.dump';
writeFileSync(backupPath, '');
const dump = spawnSync(
  'docker',
  [
    'run', '--rm', '--network', 'host',
    '-v', `${backupPath}:${dockerDumpPath}`,
    'postgres:16',
    'pg_dump', '--format=custom', '--no-owner', '--no-acl',
    '--file', dockerDumpPath, databaseUrl
  ],
  { encoding: 'utf8', timeout: 120_000 }
);
if (dump.stdout) process.stdout.write(dump.stdout);
if (dump.stderr) process.stderr.write(dump.stderr);
assert(dump.status === 0, `pg_dump failed (exit ${dump.status}).`);

const restoreUrl = new URL(databaseUrl);
restoreUrl.pathname = '/nousduta_restore_test';
await withClient(databaseUrl, (client) => client.query('CREATE DATABASE nousduta_restore_test'));
const restore = spawnSync(
  'docker',
  [
    'run', '--rm', '--network', 'host',
    '-v', `${backupPath}:${dockerDumpPath}:ro`,
    'postgres:16',
    'pg_restore', '--no-owner', '--no-acl',
    '--dbname', restoreUrl.toString(), dockerDumpPath
  ],
  { encoding: 'utf8', timeout: 120_000 }
);
if (restore.stdout) process.stdout.write(restore.stdout);
if (restore.stderr) process.stderr.write(restore.stderr);
assert(restore.status === 0, `pg_restore failed (exit ${restore.status}).`);

await withClient(restoreUrl.toString(), async (client) => {
  const migrations = await client.query('SELECT COUNT(*)::int AS count FROM schema_migrations');
  assert(migrations.rows[0].count === 5, 'Restored backup does not contain all five schema migrations.');
  const token = await client.query('SELECT encrypted_tokens FROM oauth_connections WHERE id=$1', ['primary']);
  const email = await client.query(
    'SELECT encrypted_content,encrypted_analysis FROM emails WHERE gmail_message_id=$1',
    [fixture.messageId]
  );
  const draft = await client.query('SELECT encrypted_body FROM proposed_drafts WHERE id=$1', [fixture.draftId]);
  assert(token.rowCount === 1 && email.rowCount === 1 && draft.rowCount === 1, 'Backup restore omitted encrypted fixture rows.');
  assert(decryptWithKey(token.rows[0].encrypted_tokens, nextKey) === fixture.tokens, 'Restored OAuth tokens are not decryptable.');
  assert(decryptWithKey(email.rows[0].encrypted_content, nextKey) === fixture.body, 'Restored email body is not decryptable.');
  assert(decryptWithKey(email.rows[0].encrypted_analysis, nextKey) === fixture.analysis, 'Restored email analysis is not decryptable.');
  assert(decryptWithKey(draft.rows[0].encrypted_body, nextKey) === fixture.draft, 'Restored draft is not decryptable.');
});

try { unlinkSync(backupPath); } catch { /* Temporary backup cleanup is best-effort. */ }
console.log('Disposable CI rehearsal passed: encryption rotation, old-key rejection, pg_dump and pg_restore verified.');
