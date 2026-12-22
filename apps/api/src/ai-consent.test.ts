import { describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { runWithActiveAiConsent } from './ai-consent.js';

vi.mock('./db.js', () => ({
  pool: { connect: vi.fn() }
}));


function createClient(accepted: boolean) {
  const statements: string[] = [];
  const client = {
    query: vi.fn(async (sql: string) => {
      statements.push(sql);
      if (sql.includes('SELECT accepted_at')) {
        return { rows: [{ accepted_at: accepted ? new Date('2026-12-22T00:00:00.000Z') : null }] };
      }
      return { rows: [] };
    }),
    release: vi.fn()
  };
  return { client: client as unknown as PoolClient, statements };
}

describe('AI consent request barrier', () => {
  it('holds the shared consent lock until the AI request completes', async () => {
    const { client, statements } = createClient(true);
    let finish!: (value: string) => void;
    const operation = vi.fn(() => new Promise<string>((resolve) => { finish = resolve; }));

    const result = runWithActiveAiConsent(operation, async () => client);
    await vi.waitFor(() => expect(statements).toContain(
      "SELECT accepted_at FROM ai_processing_consents WHERE id='primary' FOR SHARE"
    ));

    expect(operation).toHaveBeenCalledOnce();
    expect(statements).not.toContain('COMMIT');

    finish('analysis');
    await expect(result).resolves.toBe('analysis');
    expect(statements).toEqual([
      'BEGIN',
      "SELECT accepted_at FROM ai_processing_consents WHERE id='primary' FOR SHARE",
      'COMMIT'
    ]);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it('does not call the AI operation when consent is inactive', async () => {
    const { client, statements } = createClient(false);
    const operation = vi.fn(async () => 'must not run');

    await expect(runWithActiveAiConsent(operation, async () => client))
      .rejects.toThrow('AI processing consent is not active.');

    expect(operation).not.toHaveBeenCalled();
    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledOnce();
  });

  it('releases the consent lock when the AI request fails', async () => {
    const { client, statements } = createClient(true);
    const operation = vi.fn(async () => { throw new Error('provider failure'); });

    await expect(runWithActiveAiConsent(operation, async () => client))
      .rejects.toThrow('provider failure');

    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledOnce();
  });
});
