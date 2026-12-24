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

  it('rejects the original source when Gmail marks it as sent', () => {
    expect(isLatestInboundMessage([
      { id: 'original-inbound', internalDate: '200', labelIds: ['SENT'] }
    ], 'original-inbound')).toBe(false);
  });

  it('rejects the original source when Gmail marks it as a draft', () => {
    expect(isLatestInboundMessage([
      { id: 'original-inbound', internalDate: '200', labelIds: ['DRAFT'] }
    ], 'original-inbound')).toBe(false);
  });

  it('fails closed for empty threads and missing original identifiers', () => {
    expect(isLatestInboundMessage([], 'original-inbound')).toBe(false);
    expect(isLatestInboundMessage(undefined, 'original-inbound')).toBe(false);
    expect(isLatestInboundMessage([{ id: 'latest', internalDate: '200' }], '')).toBe(false);
  });
});
