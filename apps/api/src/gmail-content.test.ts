import { describe, expect, it } from 'vitest';
import { decodeBase64Url, extractBody, isBounceMessage, makeReplyRaw, parseAddress } from './gmail-content.js';

describe('Gmail content helpers', () => {
  it('decodes base64url UTF-8 payloads', () => {
    const encoded = Buffer.from('Namaste Gmail').toString('base64url');
    expect(decodeBase64Url(encoded)).toBe('Namaste Gmail');
  });

  it('extracts plain text from a Gmail MIME payload', () => {
    const body = Buffer.from('Hello from the inbox').toString('base64url');
    expect(extractBody({ mimeType: 'text/plain', body: { data: body } })).toBe('Hello from the inbox');
  });

  it('does not ingest MIME attachment text as message body', () => {
    const attached = Buffer.from('private attachment data').toString('base64url');
    const body = Buffer.from('Message body').toString('base64url');
    expect(extractBody({
      mimeType: 'multipart/mixed',
      parts: [
        { mimeType: 'text/plain', body: { data: body } },
        { mimeType: 'text/plain', filename: 'notes.txt', body: { data: attached } }
      ]
    })).toBe('Message body');
  });

  it('walks nested multipart/alternative and prefers plain text over HTML', () => {
    const plain = Buffer.from('Plain text wins').toString('base64url');
    const html = Buffer.from('<p>HTML fallback</p>').toString('base64url');
    expect(extractBody({
      mimeType: 'multipart/mixed',
      parts: [{
        mimeType: 'multipart/alternative',
        parts: [
          { mimeType: 'text/html', body: { data: html } },
          { mimeType: 'text/plain', body: { data: plain } }
        ]
      }]
    })).toBe('Plain text wins');
  });

  it('uses sanitised HTML when a nested message has no plain-text part', () => {
    const html = Buffer.from('<style>.hidden{display:none}</style><p>Hello &amp; welcome</p><script>ignore()</script><div>Next line<br>Second line</div>').toString('base64url');
    expect(extractBody({
      mimeType: 'multipart/related',
      parts: [{
        mimeType: 'multipart/alternative',
        parts: [{ mimeType: 'text/html', body: { data: html } }]
      }]
    })).toBe('Hello & welcome\n Next line\nSecond line');
  });

  it('ignores inline and regular attachment parts even inside nested multiparts', () => {
    const body = Buffer.from('Visible message text').toString('base64url');
    const inline = Buffer.from('image metadata that is not body text').toString('base64url');
    const attached = Buffer.from('attached notes that are not body text').toString('base64url');
    expect(extractBody({
      mimeType: 'multipart/related',
      parts: [
        { mimeType: 'text/plain', body: { data: body } },
        { mimeType: 'text/plain', filename: 'inline-image.txt', headers: [{ name: 'Content-Disposition', value: 'inline' }], body: { data: inline } },
        { mimeType: 'text/plain', headers: [{ name: 'Content-Disposition', value: 'attachment; filename="notes.txt"' }], body: { data: attached } }
      ]
    })).toBe('Visible message text');
  });

  it('parses sender display name and email address', () => {
    expect(parseAddress('Omkar Powar <omkar@example.com>')).toEqual({ name: 'Omkar Powar', email: 'omkar@example.com' });
  });

  it('recognises common delivery failure notifications', () => {
    expect(isBounceMessage('Mail Delivery Subsystem <mailer-daemon@gmail.com>', 'Delivery Status Notification (Failure)')).toBe(true);
    expect(isBounceMessage('A colleague <person@example.com>', 'Project update')).toBe(false);
  });

  it('creates an RFC 822 reply with safe headers and UTF-8 body encoding', () => {
    const raw = makeReplyRaw({
      to: 'person@example.com',
      subject: 'Re: नमस्ते',
      body: 'Thanks. नमस्ते',
      messageIdHeader: '<msg@example.com>'
    });
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    expect(decoded).toContain('To: person@example.com');
    expect(decoded).toContain('Subject: =?UTF-8?B?');
    expect(decoded).toContain('In-Reply-To: <msg@example.com>');
    const bodyPart = decoded.split('\r\n\r\n')[1];
    expect(bodyPart).toBeDefined();
    const encodedBody = (bodyPart ?? '').replace(/\r\n/g, '');
    expect(Buffer.from(encodedBody, 'base64').toString('utf8')).toBe('Thanks. नमस्ते');
  });
});
