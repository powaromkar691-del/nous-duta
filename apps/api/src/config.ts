import dotenv from 'dotenv';
import { resolve } from 'node:path';
import { z } from 'zod';

// npm workspace commands execute from apps/api; the shared .env lives at the repository root.
dotenv.config({ path: resolve(process.cwd(), '../../.env') });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVICE_ROLE: z.enum(['web', 'worker']).default('web'),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
  DASHBOARD_PASSWORD: z.string().min(12).max(512),
  SESSION_SECRET: z.string().min(32).max(512),
  TOKEN_ENCRYPTION_KEY: z.string().min(1),
  DATABASE_URL: z.string().min(1),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_REDIRECT_URI: z.string().url(),
  OPENAI_API_KEY: z.string().min(1),
  OPENAI_MODEL: z.string().default('gpt-6-luna'),
  TIMEZONE: z.string().default('Asia/Kolkata'),
  INITIAL_SYNC_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  MAX_EMAILS_TO_SYNC: z.coerce.number().int().min(100).max(50000).default(5000),
  MAX_AI_EMAILS_PER_RUN: z.coerce.number().int().min(1).max(5000).default(250),
  AI_EMAIL_CONCURRENCY: z.coerce.number().int().min(1).max(5).default(2),
  SENDING_POLICY: z.literal('review').default('review'),
  SCHEDULED_JOB_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  OPS_WEBHOOK_URL: z.preprocess((value) => value === '' ? undefined : value, z.string().url().optional())
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Please correct the required environment variables in .env or Render.');
}

const encryptionKey = Buffer.from(parsed.data.TOKEN_ENCRYPTION_KEY, 'base64');
if (encryptionKey.length !== 32 || encryptionKey.toString('base64') !== parsed.data.TOKEN_ENCRYPTION_KEY) {
  throw new Error('TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
}

const appUrl = new URL(parsed.data.APP_BASE_URL);
if (parsed.data.NODE_ENV === 'production' && parsed.data.SERVICE_ROLE === 'web' && appUrl.protocol !== 'https:') {
  throw new Error('APP_BASE_URL must use HTTPS in production.');
}
if (parsed.data.NODE_ENV === 'production' && parsed.data.SERVICE_ROLE === 'web' && parsed.data.GOOGLE_REDIRECT_URI.startsWith('http://')) {
  throw new Error('GOOGLE_REDIRECT_URI must use HTTPS in production.');
}
if (parsed.data.NODE_ENV === 'production' && parsed.data.OPS_WEBHOOK_URL) {
  const webhookUrl = new URL(parsed.data.OPS_WEBHOOK_URL);
  if (webhookUrl.protocol !== 'https:' || webhookUrl.username || webhookUrl.password) {
    throw new Error('OPS_WEBHOOK_URL must be an HTTPS URL without embedded credentials in production.');
  }
}

export const env = {
  ...parsed.data,
  APP_ORIGIN: appUrl.origin,
  TOKEN_ENCRYPTION_KEY_BYTES: encryptionKey
};
