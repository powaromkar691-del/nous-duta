import dotenv from 'dotenv';
import { resolve } from 'node:path';
import { z } from 'zod';
import pg from 'pg';

// Database utilities are also used by the migration command. Keep this config
// independent of Gmail/OpenAI so a fresh database can be migrated before those
// external credentials have been created.
dotenv.config({ path: resolve(process.cwd(), '../../.env') });

const databaseConfig = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1)
}).parse(process.env);

const { Pool } = pg;
const databaseUrl = new URL(databaseConfig.DATABASE_URL);
const isExternalRenderDatabase = databaseUrl.hostname.endsWith('.render.com');

// Render external URLs may include sslmode=require, which node-postgres can
// translate into a non-verifying TLS option and use in place of the ssl object.
// Remove URL-level SSL overrides and enforce certificate validation explicitly.
if (isExternalRenderDatabase) {
  for (const parameter of ['sslmode', 'ssl', 'sslcert', 'sslkey', 'sslrootcert']) {
    databaseUrl.searchParams.delete(parameter);
  }
}

export const pool = new Pool({
  connectionString: isExternalRenderDatabase ? databaseUrl.toString() : databaseConfig.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: isExternalRenderDatabase ? { rejectUnauthorized: true } : undefined,
  application_name: 'nousduta'
});

pool.on('error', () => console.error('Unexpected PostgreSQL pool error.'));

export async function query<T = Record<string, any>>(text: string, values: unknown[] = []) {
  return pool.query(text, values) as Promise<pg.QueryResult<T & pg.QueryResultRow>>;
}

export async function closeDatabase() {
  await pool.end();
}
