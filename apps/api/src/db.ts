import pg from 'pg';
import { env } from './config.js';

const { Pool } = pg;
export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: env.NODE_ENV === 'production' && env.DATABASE_URL.includes('render.com') ? { rejectUnauthorized: false } : undefined
});

pool.on('error', (error) => console.error('Unexpected PostgreSQL pool error:', error));

export async function query<T = Record<string, any>>(text: string, values: unknown[] = []) {
  return pool.query(text, values) as Promise<pg.QueryResult<T & pg.QueryResultRow>>;
}

export async function closeDatabase() {
  await pool.end();
}
