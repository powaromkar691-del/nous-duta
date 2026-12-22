import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptWithKey, encryptWithKey } from './crypto-envelope.js';

describe('AES-256-GCM encrypted storage envelope', () => {
  it('round-trips UTF-8 content with a fresh nonce', () => {
    const key = randomBytes(32);
    const first = encryptWithKey('NousDūta · नमस्ते', key);
    const second = encryptWithKey('NousDūta · नमस्ते', key);
    expect(first).not.toBe(second);
    expect(decryptWithKey(first, key)).toBe('NousDūta · नमस्ते');
  });

  it('rejects a different encryption key', () => {
    const encrypted = encryptWithKey('private mailbox content', randomBytes(32));
    expect(() => decryptWithKey(encrypted, randomBytes(32))).toThrow();
  });

  it('rejects modified ciphertext and malformed envelopes', () => {
    const key = randomBytes(32);
    const encrypted = encryptWithKey('sensitive', key);
    const [iv, tag, body] = encrypted.split('.');
    const encodedBody = Buffer.from(body ?? '', 'base64url').toString('base64url');
    const last = encodedBody.at(-1) ?? 'A';
    const changed = last === 'A' ? 'B' : 'A';
    const tampered = `${iv}.${tag}.${encodedBody.slice(0, -1)}${changed}`;
    expect(() => decryptWithKey(tampered, key)).toThrow();
    expect(() => decryptWithKey('not-an-envelope', key)).toThrow();
  });

  it('requires a 32-byte key', () => {
    expect(() => encryptWithKey('x', randomBytes(16))).toThrow(/32-byte/);
  });
});
