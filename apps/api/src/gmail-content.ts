import type { gmail_v1 } from 'googleapis';

export function decodeBase64Url(value?: string): string {
  if (!value) return '';
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized, 'base64').toString('utf8');
}

function stripHtml(html: string): string {
  return html
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, ' ')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n/g, '\n\n')
    .trim();
}

function isAttachmentPart(part: gmail_v1.Schema$MessagePart): boolean {
  const disposition = part.headers?.find((header) => header.name?.toLowerCase() === 'content-disposition')?.value ?? '';
  return Boolean(part.filename) || /\battachment\b/i.test(disposition);
}

function collectParts(
  payload?: gmail_v1.Schema$MessagePart,
  output: { plain: string[]; html: string[] } = { plain: [], html: [] }
) {
  if (!payload || isAttachmentPart(payload)) return output;
  if (payload.body?.data) {
    const decoded = decodeBase64Url(payload.body.data);
    if (payload.mimeType === 'text/plain') output.plain.push(decoded);
    if (payload.mimeType === 'text/html') output.html.push(decoded);
  }
  for (const part of payload.parts ?? []) collectParts(part, output);
  return output;
}

export function extractBody(payload?: gmail_v1.Schema$MessagePart): string {
  const parts = collectParts(payload);
  const text = parts.plain.join('\n\n').trim();
  return (text || parts.html.map(stripHtml).join('\n\n')).slice(0, 30_000);
}

export function getHeader(headers: gmail_v1.Schema$MessagePartHeader[] | undefined, name: string): string {
  return headers?.find((header) => header.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
}

export function parseAddress(value: string): { name: string | null; email: string | null } {
  const match = value.match(/^(.*?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/);
  const rawEmail = match?.[2] ?? value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ?? '';
  const rawName = match?.[1]?.replace(/^"|"$/g, '').trim() ?? '';
  return { name: rawName || null, email: rawEmail || null };
}

export function isBounceMessage(from: string, subject: string): boolean {
  const source = `${from} ${subject}`.toLowerCase();
  return /mailer-daemon|postmaster|delivery status notification|undelivered mail|delivery failure|returned mail/.test(source);
}

export function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim();
}

function encodeHeader(value: string): string {
  const safe = sanitizeHeader(value);
  if (/[^\x20-\x7E]/.test(safe)) {
    return `=?UTF-8?B?${Buffer.from(safe, 'utf8').toString('base64')}?=`;
  }
  return safe;
}

export function makeReplyRaw(input: {
  to: string;
  subject: string;
  body: string;
  messageIdHeader?: string | null;
  referencesHeader?: string | null;
}) {
  const bodyBase64 = Buffer.from(input.body, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd();
  const headers = [
    `To: ${sanitizeHeader(input.to)}`,
    `Subject: ${encodeHeader(input.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64'
  ];
  if (input.messageIdHeader) headers.push(`In-Reply-To: ${sanitizeHeader(input.messageIdHeader)}`);
  const references = [input.referencesHeader, input.messageIdHeader].filter(Boolean).join(' ');
  if (references) headers.push(`References: ${sanitizeHeader(references)}`);
  return Buffer.from(`${headers.join('\r\n')}\r\n\r\n${bodyBase64}`, 'utf8').toString('base64url');
}
