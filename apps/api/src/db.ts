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
export const pool = new Pool({
  connectionString: databaseConfig.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: databaseConfig.NODE_ENV === 'production' && databaseConfig.DATABASE_URL.includes('render.com')
    ? { rejectUnauthorized: false }
    : undefined,
  application_name: 'nousduta'
});

pool.on('error', () => console.error('Unexpected PostgreSQL pool error.'));

export async function query<T = Record<string, any>>(text: string, values: unknown[] = []) {
  return pool.query(text, values) as Promise<pg.QueryResult<T & pg.QueryResultRow>>;
}

export async function closeDatabase() {
  await pool.end();
}
