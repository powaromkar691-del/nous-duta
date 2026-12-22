export const AUTO_SEND_CATEGORIES = ['personal', 'work', 'academic'] as const;
export const AUTO_SEND_MIN_CONFIDENCE = 0.95;
export const AUTO_SEND_MAX_AGE_HOURS = 24;

export type AutoSendPolicyInput = {
  enabled: boolean;
  consentActive: boolean;
  gmailConnected: boolean;
  allowedRecipients: string[];
  allowedCategories: string[];
  dailyLimit: number;
  sentLast24Hours: number;
  recipient: string;
  senderAddress: string;
  category: string;
  confidence: number;
  requiresReply: boolean;
  isInbound: boolean;
  isLatestUnanswered: boolean;
  isBounce: boolean;
  labels: string[];
  sourceReceivedAt: Date | string | null;
  now?: Date;
};

export type AutoSendDecision = { eligible: true; reason: 'eligible' } | { eligible: false; reason: string };

export function evaluateAutoSendPolicy(input: AutoSendPolicyInput): AutoSendDecision {
  if (!input.enabled) return { eligible: false, reason: 'automatic_sending_disabled' };
  if (!input.consentActive) return { eligible: false, reason: 'ai_consent_inactive' };
  if (!input.gmailConnected) return { eligible: false, reason: 'gmail_disconnected' };
  if (!Number.isInteger(input.dailyLimit) || input.dailyLimit < 1 || input.dailyLimit > 20) {
    return { eligible: false, reason: 'invalid_daily_limit' };
  }
  if (input.sentLast24Hours >= input.dailyLimit) return { eligible: false, reason: 'daily_limit_reached' };
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(input.recipient)) {
    return { eligible: false, reason: 'invalid_recipient' };
  }
  const allowed = input.allowedRecipients.map((value) => value.trim().toLowerCase());
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(input.senderAddress)) {
    return { eligible: false, reason: 'invalid_sender' };
  }
  if (!allowed.includes(input.senderAddress.trim().toLowerCase())) {
    return { eligible: false, reason: 'sender_not_allowlisted' };
  }
  if (!allowed.includes(input.recipient.trim().toLowerCase())) {
    return { eligible: false, reason: 'recipient_not_allowlisted' };
  }
  if (!AUTO_SEND_CATEGORIES.includes(input.category as typeof AUTO_SEND_CATEGORIES[number]) ||
      !input.allowedCategories.includes(input.category)) {
    return { eligible: false, reason: 'category_not_allowed' };
  }
  if (!Number.isFinite(input.confidence) || input.confidence < AUTO_SEND_MIN_CONFIDENCE || input.confidence > 1) {
    return { eligible: false, reason: 'confidence_below_threshold' };
  }
  if (!input.requiresReply || !input.isInbound || !input.isLatestUnanswered) {
    return { eligible: false, reason: 'not_latest_unanswered_inbound_reply' };
  }
  if (input.isBounce) return { eligible: false, reason: 'bounce_message' };
  const excludedLabels = ['SPAM', 'TRASH', 'CATEGORY_PROMOTIONS', 'DRAFT'];
  if (input.labels.some((label) => excludedLabels.includes(label))) {
    return { eligible: false, reason: 'excluded_gmail_label' };
  }
  const receivedAt = input.sourceReceivedAt ? new Date(input.sourceReceivedAt) : null;
  if (!receivedAt || Number.isNaN(receivedAt.getTime())) {
    return { eligible: false, reason: 'missing_source_timestamp' };
  }
  const ageMs = (input.now ?? new Date()).getTime() - receivedAt.getTime();
  if (ageMs < 0 || ageMs > AUTO_SEND_MAX_AGE_HOURS * 60 * 60 * 1000) {
    return { eligible: false, reason: 'source_message_outside_24_hour_window' };
  }
  return { eligible: true, reason: 'eligible' };
}
