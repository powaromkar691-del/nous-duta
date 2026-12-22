import { randomBytes } from 'node:crypto';
import { pool } from './db.js';
import { decryptWithKey, encryptWithKey } from './crypto-envelope.js';
import { env } from './config.js';

function readNextKey(): Buffer {
  const value = process.env.TOKEN_ENCRYPTION_KEY_NEXT;
  if (!value) throw new Error('TOKEN_ENCRYPTION_KEY_NEXT is required for key rotation.');
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) {
    throw new Error('TOKEN_ENCRYPTION_KEY_NEXT must be a canonical base64-encoded 32-byte key.');
  }
  if (key.equals(env.TOKEN_ENCRYPTION_KEY_BYTES)) {
    throw new Error('The new encryption key must differ from the current key.');
  }
  return key;
}

async function rotate() {
  const nextKey = readNextKey();
  const client = await pool.connect();
  let tokenCount = 0;
  let emailContentCount = 0;
  let analysisCount = 0;
  let draftCount = 0;

  try {
    await client.query('BEGIN');

    const tokens = await client.query<{ id: string; encrypted_tokens: string }>(
      'SELECT id,encrypted_tokens FROM oauth_connections WHERE encrypted_tokens IS NOT NULL FOR UPDATE'
    );
    for (const row of tokens.rows) {
      const plain = decryptWithKey(row.encrypted_tokens, env.TOKEN_ENCRYPTION_KEY_BYTES);
      await client.query('UPDATE oauth_connections SET encrypted_tokens=$1,updated_at=NOW() WHERE id=$2', [
        encryptWithKey(plain, nextKey), row.id
      ]);
      tokenCount += 1;
    }

    let lastEmailId = '';
    while (true) {
      const page = await client.query<{
        gmail_message_id: string;
        encrypted_content: string | null;
        encrypted_analysis: string | null;
      }>(
        `SELECT gmail_message_id,encrypted_content,encrypted_analysis
         FROM emails WHERE gmail_message_id > $1
         ORDER BY gmail_message_id LIMIT 100 FOR UPDATE`,
        [lastEmailId]
      );
      if (!page.rows.length) break;
      for (const row of page.rows) {
        if (row.encrypted_content) {
          const plain = decryptWithKey(row.encrypted_content, env.TOKEN_ENCRYPTION_KEY_BYTES);
          await client.query('UPDATE emails SET encrypted_content=$1 WHERE gmail_message_id=$2', [
            encryptWithKey(plain, nextKey), row.gmail_message_id
          ]);
          emailContentCount += 1;
        }
        if (row.encrypted_analysis) {
          const plain = decryptWithKey(row.encrypted_analysis, env.TOKEN_ENCRYPTION_KEY_BYTES);
          await client.query('UPDATE emails SET encrypted_analysis=$1 WHERE gmail_message_id=$2', [
            encryptWithKey(plain, nextKey), row.gmail_message_id
          ]);
          analysisCount += 1;
        }
        lastEmailId = row.gmail_message_id;
      }
    }

    let lastDraftId = '';
    while (true) {
      const page = await client.query<{ id: string; encrypted_body: string }>(
        `SELECT id::text AS id,encrypted_body FROM proposed_drafts
         WHERE id::text > $1 ORDER BY id::text LIMIT 100 FOR UPDATE`,
        [lastDraftId]
      );
      if (!page.rows.length) break;
      for (const row of page.rows) {
        const plain = decryptWithKey(row.encrypted_body, env.TOKEN_ENCRYPTION_KEY_BYTES);
        await client.query('UPDATE proposed_drafts SET encrypted_body=$1 WHERE id=$2', [
          encryptWithKey(plain, nextKey), row.id
        ]);
        draftCount += 1;
        lastDraftId = row.id;
      }
    }

    await client.query('COMMIT');
    console.log(JSON.stringify({
      event: 'encryption_key_rotation.completed',
      oauthTokens: tokenCount,
      emailBodies: emailContentCount,
      emailAnalyses: analysisCount,
      proposedDrafts: draftCount
    }));
    console.log('Update TOKEN_ENCRYPTION_KEY to TOKEN_ENCRYPTION_KEY_NEXT on every app service before restarting any worker.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Encryption key rotation failed; transaction rolled back:', error instanceof Error ? error.name : 'UnknownError');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

try {
  await rotate();
} catch {
  process.exitCode = 1;
}
