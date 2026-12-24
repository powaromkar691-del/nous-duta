import { beforeEach, describe, expect, it, vi } from 'vitest';
import { query } from '../db.js';
import { flushOAuthTokenWrites, getGmailClient } from '../gmail.js';
import { syncMailbox } from './sync.js';

vi.mock('../config.js', () => ({
  env: { MAX_EMAILS_TO_SYNC: 5_000, INITIAL_SYNC_DAYS: 90 }
}));
vi.mock('../db.js', () => ({ query: vi.fn() }));
vi.mock('../gmail.js', () => ({
  getGmailClient: vi.fn(),
  flushOAuthTokenWrites: vi.fn()
}));
vi.mock('../security.js', () => ({
  encrypt: (value: string) => `encrypted:${value}`
}));

const mockQuery = vi.mocked(query);
const mockGetGmailClient = vi.mocked(getGmailClient);
const mockFlushOAuthTokenWrites = vi.mocked(flushOAuthTokenWrites);

type ConnectionState = {
  history_id: string | null;
  initial_sync_complete: boolean;
  full_sync_page_token: string | null;
  sync_start_history_id: string | null;
  sync_after_date: string | null;
};

function gmailMessage(id: string) {
  return {
    data: {
      id,
      threadId: `thread-${id}`,
      internalDate: '1797760800000',
      snippet: `Synthetic snippet for ${id}`,
      labelIds: ['INBOX'],
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: 'Sender Example <sender@example.test>' },
          { name: 'To', value: 'Mailbox Owner <owner@example.test>' },
          { name: 'Subject', value: `Synthetic subject ${id}` },
          { name: 'Message-ID', value: `<${id}@example.test>` }
        ],
        body: { data: Buffer.from(`Synthetic message body for ${id}`).toString('base64url') }
      }
    }
  };
}

function makeGmail() {
  return {
    users: {
      getProfile: vi.fn(),
      messages: {
        list: vi.fn(),
        get: vi.fn()
      },
      history: {
        list: vi.fn()
      }
    }
  };
}

function installConnectionState(state: ConnectionState) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.startsWith('SELECT history_id')) {
      return { rows: [state] } as never;
    }
    return { rows: [] } as never;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFlushOAuthTokenWrites.mockResolvedValue(undefined);
});

describe('Gmail mailbox synchronization fixtures', () => {
  it('deduplicates changed IDs across history pages and removes deleted messages', async () => {
    const state: ConnectionState = {
      history_id: 'history-start',
      initial_sync_complete: true,
      full_sync_page_token: null,
      sync_start_history_id: null,
      sync_after_date: null
    };
    installConnectionState(state);

    const gmail = makeGmail();
    gmail.users.history.list
      .mockResolvedValueOnce({
        data: {
          historyId: 'history-page-1',
          nextPageToken: 'history-page-2',
          history: [{
            messagesAdded: [{ message: { id: 'message-1' } }],
            messagesDeleted: [{ message: { id: 'message-2' } }]
          }]
        }
      } as never)
      .mockResolvedValueOnce({
        data: {
          historyId: 'history-final',
          history: [{
            labelsAdded: [{ message: { id: 'message-1' } }],
            messagesAdded: [{ message: { id: 'message-2' } }]
          }]
        }
      } as never);
    gmail.users.messages.get.mockResolvedValue(gmailMessage('message-1') as never);
    mockGetGmailClient.mockResolvedValue(gmail as never);

    const count = await syncMailbox();

    expect(count).toBe(1);
    expect(gmail.users.history.list).toHaveBeenCalledTimes(2);
    expect(gmail.users.history.list).toHaveBeenNthCalledWith(1, {
      userId: 'me',
      startHistoryId: 'history-start',
      pageToken: undefined
    });
    expect(gmail.users.history.list).toHaveBeenNthCalledWith(2, {
      userId: 'me',
      startHistoryId: 'history-start',
      pageToken: 'history-page-2'
    });
    expect(gmail.users.messages.get).toHaveBeenCalledTimes(1);
    expect(gmail.users.messages.get).toHaveBeenCalledWith({
      userId: 'me',
      id: 'message-1',
      format: 'full'
    });
    expect(mockQuery).toHaveBeenCalledWith(
      'DELETE FROM emails WHERE gmail_message_id = ANY($1::text[])',
      [['message-2']]
    );
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET history_id=$1'),
      ['history-final']
    );
    expect(mockFlushOAuthTokenWrites).toHaveBeenCalledOnce();
  });

  it('finishes a paginated initial scan and checkpoints the history cursor', async () => {
    const state: ConnectionState = {
      history_id: null,
      initial_sync_complete: false,
      full_sync_page_token: 'messages-page-1',
      sync_start_history_id: 'history-at-start',
      sync_after_date: '2026/12/01'
    };
    installConnectionState(state);

    const gmail = makeGmail();
    gmail.users.messages.list
      .mockResolvedValueOnce({
        data: {
          messages: [{ id: 'message-1' }],
          nextPageToken: 'messages-page-2'
        }
      } as never)
      .mockResolvedValueOnce({
        data: { messages: [{ id: 'message-2' }] }
      } as never);
    gmail.users.messages.get
      .mockResolvedValueOnce(gmailMessage('message-1') as never)
      .mockResolvedValueOnce(gmailMessage('message-2') as never);
    gmail.users.history.list.mockResolvedValueOnce({
      data: { historyId: 'history-after-initial-scan', history: [] }
    } as never);
    mockGetGmailClient.mockResolvedValue(gmail as never);

    const count = await syncMailbox();

    expect(count).toBe(2);
    expect(gmail.users.messages.list).toHaveBeenCalledTimes(2);
    expect(gmail.users.messages.list).toHaveBeenNthCalledWith(1, {
      userId: 'me',
      q: 'in:anywhere after:2026/12/01',
      maxResults: 100,
      pageToken: 'messages-page-1',
      includeSpamTrash: true
    });
    expect(gmail.users.messages.list).toHaveBeenNthCalledWith(2, {
      userId: 'me',
      q: 'in:anywhere after:2026/12/01',
      maxResults: 100,
      pageToken: 'messages-page-2',
      includeSpamTrash: true
    });
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET full_sync_page_token=$1'),
      ['messages-page-2']
    );
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET initial_sync_complete=TRUE')
    );
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET history_id=$1'),
      ['history-after-initial-scan']
    );
  });

  it('restarts a full scan when Gmail reports an expired history cursor', async () => {
    const state: ConnectionState = {
      history_id: 'expired-history-id',
      initial_sync_complete: true,
      full_sync_page_token: null,
      sync_start_history_id: null,
      sync_after_date: null
    };
    installConnectionState(state);

    const gmail = makeGmail();
    gmail.users.history.list
      .mockRejectedValueOnce({ code: 404 })
      .mockResolvedValueOnce({
        data: { historyId: 'fresh-history-id', history: [] }
      } as never);
    gmail.users.getProfile.mockResolvedValue({
      data: { historyId: 'fresh-start-history-id' }
    } as never);
    gmail.users.messages.list.mockResolvedValueOnce({
      data: { messages: [] }
    } as never);
    mockGetGmailClient.mockResolvedValue(gmail as never);

    const count = await syncMailbox();

    expect(count).toBe(0);
    expect(gmail.users.getProfile).toHaveBeenCalledOnce();
    expect(gmail.users.messages.list).toHaveBeenCalledOnce();
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET sync_start_history_id=$1'),
      ['fresh-start-history-id', expect.any(String)]
    );
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET initial_sync_complete=TRUE')
    );
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET history_id=$1'),
      ['fresh-history-id']
    );
  });
  it.each([429, 500, 503])('preserves transient Gmail API errors (%s) without resetting the cursor', async (status) => {
    const state: ConnectionState = {
      history_id: 'valid-history-id',
      initial_sync_complete: true,
      full_sync_page_token: null,
      sync_start_history_id: null,
      sync_after_date: null
    };
    installConnectionState(state);
    const gmail = makeGmail();
    const providerError = { code: status };
    gmail.users.history.list.mockRejectedValueOnce(providerError);
    mockGetGmailClient.mockResolvedValue(gmail as never);

    await expect(syncMailbox()).rejects.toBe(providerError);
    expect(gmail.users.messages.list).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('SET sync_start_history_id=$1'))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('SET history_id=$1'))).toBe(false);
    expect(mockFlushOAuthTokenWrites).toHaveBeenCalledOnce();
  });

});
