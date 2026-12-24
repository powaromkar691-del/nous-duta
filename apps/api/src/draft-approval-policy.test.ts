import { describe, expect, it } from 'vitest';
import { isLatestInboundMessage } from './draft-approval-policy.js';

describe('live Gmail draft approval safety', () => {
  it('allows only the exact latest inbound source message', () => {
    expect(isLatestInboundMessage([
      { id: 'older-inbound', internalDate: '100', labelIds: ['INBOX'] },
      { id: 'original-inbound', internalDate: '200', labelIds: ['INBOX'] }
    ], 'original-inbound')).toBe(true);
  });

  it('rejects a source when a newer conversation message exists', () => {
    expect(isLatestInboundMessage([
      { id: 'original-inbound', internalDate: '100', labelIds: ['INBOX'] },
      { id: 'newer-inbound', internalDate: '200', labelIds: ['INBOX'] }
    ], 'original-inbound')).toBe(false);
  });

  it('rejects the source when the latest message is already sent', () => {
    expect(isLatestInboundMessage([
      { id: 'original-inbound', internalDate: '100', labelIds: ['INBOX'] },
      { id: 'sent-reply', internalDate: '200', labelIds: ['SENT'] }
    ], 'original-inbound')).toBe(false);
  });

  it('rejects a draft message as the source of a new reply', () => {
    expect(isLatestInboundMessage([
      { id: 'original-inbound', internalDate: '100', labelIds: ['INBOX'] },
      { id: 'gmail-draft', internalDate: '200', labelIds: ['DRAFT'] }
    ], 'original-inbound')).toBe(false);
  });

  it('fails closed for empty threads and missing original identifiers', () => {
    expect(isLatestInboundMessage([], 'original-inbound')).toBe(false);
    expect(isLatestInboundMessage(undefined, 'original-inbound')).toBe(false);
    expect(isLatestInboundMessage([{ id: 'latest', internalDate: '200' }], '')).toBe(false);
  });
});
