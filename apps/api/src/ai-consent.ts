import type { PoolClient } from 'pg';
import { pool } from './db.js';

/**
 * Hold a shared lock on the consent row for the entire external AI request.
 * A revoke operation updates this row, so PostgreSQL makes revocation wait
 * until in-flight requests finish and prevents later requests from passing.
 */
export async function runWithActiveAiConsent<T>(
  operation: () => Promise<T>,
  connect: () => Promise<PoolClient> = () => pool.connect()
): Promise<T> {
  const client = await connect();
  let transactionOpen = false;

  try {
    await client.query('BEGIN');
    transactionOpen = true;
    const consent = await client.query<{ accepted_at: Date | null }>(
      "SELECT accepted_at FROM ai_processing_consents WHERE id='primary' FOR SHARE"
    );
    if (!consent.rows[0]?.accepted_at) {
      throw new Error('AI processing consent is not active.');
    }

    const result = await operation();
    await client.query('COMMIT');
    transactionOpen = false;
    return result;
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
