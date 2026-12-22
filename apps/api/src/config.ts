import dotenv from 'dotenv';
import { resolve } from 'node:path';
import { z } from 'zod';

// Workspace scripts execute from apps/api; keep the real .env at the repository root.
dotenv.config({ path: resolve(process.cwd(), '../../.env') });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_BASE_URL: z.string().url().default('http://localhost:4000'),
  DASHBOARD_PASSWORD: z.string().min(12),
  SESSION_SECRET: z.string().min(32),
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
  SENDING_POLICY: z.literal('review').default('review')
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Please correct the required environment variables in .env.');
}

const encryptionKey = Buffer.from(parsed.data.TOKEN_ENCRYPTION_KEY, 'base64');
if (encryptionKey.length !== 32) {
  throw new Error('TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
}

export const env = { ...parsed.data, TOKEN_ENCRYPTION_KEY_BYTES: encryptionKey };
