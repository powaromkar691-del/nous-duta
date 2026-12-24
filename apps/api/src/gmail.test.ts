import { beforeEach, describe, expect, it, vi } from 'vitest';
import { query } from './db.js';
import { decrypt, encrypt } from './security.js';
import { GMAIL_SCOPES, persistOAuthTokens } from './gmail.js';

vi.mock('./config.js', () => ({
  env: {
    GOOGLE_CLIENT_ID: 'test-client-id',
    GOOGLE_CLIENT_SECRET: 'test-client-secret',
    GOOGLE_REDIRECT_URI: 'http://localhost:4000/auth/google/callback'
  }
}));
vi.mock('./db.js', () => ({ query: vi.fn() }));
vi.mock('./security.js', () => ({
  decrypt: vi.fn(),
  encrypt: vi.fn()
}));

const mockQuery = vi.mocked(query);
const mockDecrypt = vi.mocked(decrypt);
const mockEncrypt = vi.mocked(encrypt);

beforeEach(() => {
  vi.clearAllMocks();
  mockEncrypt.mockImplementation((value: string) => `encrypted:${value}`);
});

describe('Gmail OAuth credential persistence', () => {
  it('preserves the existing refresh token when Google omits it for the same mailbox', async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT email, encrypted_tokens')) {
        return {
          rows: [{
            email: 'owner@example.test',
            encrypted_tokens: 'encrypted:previous'
          }]
        } as never;
      }
      return { rows: [] } as never;
    });
    mockDecrypt.mockReturnValue(JSON.stringify({
      access_token: 'old-access-token',
      refresh_token: 'long-lived-refresh-token'
    }));

    await persistOAuthTokens('OWNER@example.test', {
      access_token: 'new-access-token',
      expiry_date: 1_800_000_000_000
    }, 'history-123');

    const insertCall = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO oauth_connections'));
    expect(insertCall).toBeDefined();
    const values = insertCall?.[1] as unknown[];
    expect(values[0]).toBe('OWNER@example.test');
    expect(JSON.parse(String(values[1]).replace(/^encrypted:/, ''))).toEqual({
      access_token: 'new-access-token',
      refresh_token: 'long-lived-refresh-token',
      expiry_date: 1_800_000_000_000
    });
    expect(values[2]).toBe('history-123');
  });

  it('does not carry credentials across a mailbox change', async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT email, encrypted_tokens')) {
        return {
          rows: [{
            email: 'previous-owner@example.test',
            encrypted_tokens: 'encrypted:previous'
          }]
        } as never;
      }
      return { rows: [] } as never;
    });

    await persistOAuthTokens('new-owner@example.test', {
      access_token: 'new-access-token'
    }, 'new-history');

    expect(mockDecrypt).not.toHaveBeenCalled();
    const insertCall = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO oauth_connections'));
    const values = insertCall?.[1] as unknown[];
    expect(JSON.parse(String(values[1]).replace(/^encrypted:/, ''))).toEqual({
      access_token: 'new-access-token'
    });
    expect(values[2]).toBe('new-history');
  });

  it('requests only the Gmail scopes used by the application', () => {
    expect(GMAIL_SCOPES).toEqual([
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose'
    ]);
  });
});
