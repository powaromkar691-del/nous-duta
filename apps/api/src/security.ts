import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from './config.js';

const algorithm = 'aes-256-gcm';

export function encrypt(plainText: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(algorithm, env.TOKEN_ENCRYPTION_KEY_BYTES, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((part) => part.toString('base64url')).join('.');
}

export function decrypt(cipherText: string): string {
  const [ivText, tagText, bodyText] = cipherText.split('.');
  if (!ivText || !tagText || !bodyText) throw new Error('Encrypted value has an invalid format.');
  const decipher = createDecipheriv(algorithm, env.TOKEN_ENCRYPTION_KEY_BYTES, Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(bodyText, 'base64url')), decipher.final()]).toString('utf8');
}

export function safeStringEqual(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function randomState(): string {
  return randomBytes(32).toString('hex');
}
