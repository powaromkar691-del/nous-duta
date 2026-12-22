import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const algorithm = 'aes-256-gcm';

function assertKey(key: Buffer) {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte key.');
  }
}

export function encryptWithKey(plainText: string, key: Buffer): string {
  assertKey(key);
  const iv = randomBytes(12);
  const cipher = createCipheriv(algorithm, key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((part) => part.toString('base64url')).join('.');
}

export function decryptWithKey(cipherText: string, key: Buffer): string {
  assertKey(key);
  const parts = cipherText.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) {
    throw new Error('Encrypted value has an invalid format.');
  }
  const [ivText, tagText, bodyText] = parts as [string, string, string];
  const iv = Buffer.from(ivText, 'base64url');
  const tag = Buffer.from(tagText, 'base64url');
  const body = Buffer.from(bodyText, 'base64url');
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Encrypted value has invalid AES-GCM parameters.');
  const decipher = createDecipheriv(algorithm, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}
