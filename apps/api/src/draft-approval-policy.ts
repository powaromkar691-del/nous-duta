import type { gmail_v1 } from 'googleapis';

/**
 * A proposed reply can only be approved while its source is still the latest
 * inbound message in the live Gmail conversation. Sent and draft messages are
 * never valid source messages for this approval path.
 */
export function isLatestInboundMessage(
  messages: gmail_v1.Schema$Message[] | undefined,
  originalMessageId: string
): boolean {
  const latest = [...(messages ?? [])].sort(
    (a, b) => Number(b.internalDate ?? 0) - Number(a.internalDate ?? 0)
  )[0];

  return Boolean(
    latest &&
    latest.id === originalMessageId &&
    !latest.labelIds?.includes('SENT') &&
    !latest.labelIds?.includes('DRAFT')
  );
}
