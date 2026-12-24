import type { gmail_v1 } from 'googleapis';

export function decodeBase64Url(value?: string): string {
  if (!value || typeof value !== 'string') return '';
  const normalized = value.trim().replace(/-/g, '+').replace(/_/g, '/');
  const unpadded = normalized.replace(/=+$/, '');
  const padding = normalized.slice(unpadded.length);
  if (!/^[A-Za-z0-9+/]*$/.test(unpadded) || unpadded.length % 4 === 1 ||
      padding.length > 2 || (padding.length > 0 && normalized.length % 4 !== 0)) return '';
  return Buffer.from(unpadded, 'base64').toString('utf8');
}

function decodeQuotedPrintable(value: string): string {
  const input = Buffer.from(value, 'latin1');
  const output: number[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const current = input[index]!;
    if (current === 0x3d && (input[index + 1] === 0x0a || (input[index + 1] === 0x0d && input[index + 2] === 0x0a))) {
      index += input[index + 1] === 0x0d ? 2 : 1;
      continue;
    }
    if (current === 0x3d && index + 2 < input.length) {
      const hex = String.fromCharCode(input[index + 1]!, input[index + 2]!);
      if (/^[0-9a-f]{2}$/i.test(hex)) {
        output.push(Number.parseInt(hex, 16));
        index += 2;
        continue;
      }
    }
    output.push(current);
  }
  return Buffer.from(output).toString('utf8');
}

function decodeHtmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&', apos: "'", copy: '©', gt: '>', hellip: '…', lt: '<',
    mdash: '—', nbsp: ' ', ndash: '–', quot: '"', reg: '®', trade: '™'
  };
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (entity, token: string) => {
    if (token[0] === '#') {
      const hex = token[1]?.toLowerCase() === 'x';
      const codePoint = Number.parseInt(token.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff && !(codePoint >= 0xd800 && codePoint <= 0xdfff)) {
        return String.fromCodePoint(codePoint);
      }
      return entity;
    }
    return named[token.toLowerCase()] ?? entity;
  });
}

function stripHtml(html: string): string {
  return decodeHtmlEntities(html
    .replace(/<\s*(script|style)\b[^>]*>[\s\S]*?(?:<\s*\/\s*\1\s*>|$)/gi, ' ')
    .replace(/<\s*br\b[^>]*\/?\s*>/gi, '\n')
    .replace(/<\s*\/(?:p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n/g, '\n\n')
  ).trim();
}

function isAttachmentPart(part: gmail_v1.Schema$MessagePart): boolean {
  const disposition = part.headers
    ?.filter((header) => header.name?.toLowerCase() === 'content-disposition')
    .map((header) => header.value ?? '')
    .join('; ') ?? '';
  return Boolean(part.filename?.trim()) ||
    /^\s*attachment(?:\s*;|\s*$)/i.test(disposition) ||
    /\bfilename\*?\s*=/i.test(disposition);
}

function collectParts(
  payload?: gmail_v1.Schema$MessagePart,
  output: { plain: string[]; html: string[] } = { plain: [], html: [] }
) {
  if (!payload || isAttachmentPart(payload)) return output;
  if (payload.body?.data) {
    const decodedBase64 = decodeBase64Url(payload.body.data);
    const transferEncoding = payload.headers
      ?.find((header) => header.name?.toLowerCase() === 'content-transfer-encoding')
      ?.value?.trim().toLowerCase();
    const decoded = transferEncoding === 'quoted-printable'
      ? decodeQuotedPrintable(decodedBase64)
      : decodedBase64;
    if (payload.mimeType === 'text/plain' && decoded) output.plain.push(decoded);
    if (payload.mimeType === 'text/html' && decoded) output.html.push(decoded);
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
