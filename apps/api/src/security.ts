import { randomBytes, timingSafeEqual } from 'node:crypto';
import { decryptWithKey, encryptWithKey } from './crypto-envelope.js';
import { env } from './config.js';

export function encrypt(plainText: string): string {
  return encryptWithKey(plainText, env.TOKEN_ENCRYPTION_KEY_BYTES);
}

export function decrypt(cipherText: string): string {
  return decryptWithKey(cipherText, env.TOKEN_ENCRYPTION_KEY_BYTES);
}

export function safeStringEqual(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function randomState(): string {
  return randomBytes(32).toString('hex');
}
