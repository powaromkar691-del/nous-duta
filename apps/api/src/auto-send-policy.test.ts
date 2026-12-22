import { describe, expect, it } from 'vitest';
import { evaluateAutoSendPolicy, AUTO_SEND_MIN_CONFIDENCE } from './auto-send-policy.js';

const now = new Date('2026-12-22T12:00:00.000Z');
const valid = {
  enabled: true,
  consentActive: true,
  gmailConnected: true,
  allowedRecipients: ['reply@example.com'],
  allowedCategories: ['personal', 'work', 'academic'],
  dailyLimit: 5,
  sentLast24Hours: 0,
  recipient: 'Reply@Example.com',
  senderAddress: 'reply@example.com',
  category: 'work',
  confidence: AUTO_SEND_MIN_CONFIDENCE,
  requiresReply: true,
  isInbound: true,
  isLatestUnanswered: true,
  isBounce: false,
  labels: [],
  sourceReceivedAt: new Date('2026-12-22T11:00:00.000Z'),
  now
};

describe('automatic send policy', () => {
  it('allows a fresh, high-confidence reply to an exact allowlisted sender and recipient', () => {
    expect(evaluateAutoSendPolicy(valid)).toEqual({ eligible: true, reason: 'eligible' });
  });
  it('is disabled unless the owner enables it', () => {
    expect(evaluateAutoSendPolicy({ ...valid, enabled: false }).reason).toBe('automatic_sending_disabled');
  });
  it('requires active AI consent and a connected Gmail account', () => {
    expect(evaluateAutoSendPolicy({ ...valid, consentActive: false }).reason).toBe('ai_consent_inactive');
    expect(evaluateAutoSendPolicy({ ...valid, gmailConnected: false }).reason).toBe('gmail_disconnected');
  });
  it('requires both sender and reply recipient to match the allowlist', () => {
    expect(evaluateAutoSendPolicy({ ...valid, recipient: 'other@example.com' }).reason).toBe('recipient_not_allowlisted');
    expect(evaluateAutoSendPolicy({ ...valid, senderAddress: 'attacker@example.net' }).reason).toBe('sender_not_allowlisted');
    expect(evaluateAutoSendPolicy({ ...valid, senderAddress: 'invalid' }).reason).toBe('invalid_sender');
  });
  it('limits categories to the owner-approved safe category set', () => {
    expect(evaluateAutoSendPolicy({ ...valid, category: 'finance' }).reason).toBe('category_not_allowed');
    expect(evaluateAutoSendPolicy({ ...valid, allowedCategories: ['personal'] }).reason).toBe('category_not_allowed');
  });
  it('requires at least 95 percent model confidence', () => {
    expect(evaluateAutoSendPolicy({ ...valid, confidence: 0.9499 }).reason).toBe('confidence_below_threshold');
    expect(evaluateAutoSendPolicy({ ...valid, confidence: 1.01 }).reason).toBe('confidence_below_threshold');
  });
  it('enforces a rolling 24-hour sending cap', () => {
    expect(evaluateAutoSendPolicy({ ...valid, sentLast24Hours: 5 }).reason).toBe('daily_limit_reached');
  });
  it('requires the latest unanswered inbound message', () => {
    expect(evaluateAutoSendPolicy({ ...valid, isLatestUnanswered: false }).reason).toBe('not_latest_unanswered_inbound_reply');
    expect(evaluateAutoSendPolicy({ ...valid, isInbound: false }).reason).toBe('not_latest_unanswered_inbound_reply');
    expect(evaluateAutoSendPolicy({ ...valid, requiresReply: false }).reason).toBe('not_latest_unanswered_inbound_reply');
  });
  it('never sends bounce, spam, trash, promotional, or draft messages', () => {
    expect(evaluateAutoSendPolicy({ ...valid, isBounce: true }).reason).toBe('bounce_message');
    expect(evaluateAutoSendPolicy({ ...valid, labels: ['SPAM'] }).reason).toBe('excluded_gmail_label');
    expect(evaluateAutoSendPolicy({ ...valid, labels: ['CATEGORY_PROMOTIONS'] }).reason).toBe('excluded_gmail_label');
  });
  it('requires a valid source timestamp no older than 24 hours', () => {
    expect(evaluateAutoSendPolicy({ ...valid, sourceReceivedAt: null }).reason).toBe('missing_source_timestamp');
    expect(evaluateAutoSendPolicy({ ...valid, sourceReceivedAt: new Date('2026-12-21T11:59:59.000Z') }).reason).toBe('source_message_outside_24_hour_window');
    expect(evaluateAutoSendPolicy({ ...valid, sourceReceivedAt: new Date('2026-12-22T13:00:00.000Z') }).reason).toBe('source_message_outside_24_hour_window');
  });
});
