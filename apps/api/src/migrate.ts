import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';

const migrationPath = fileURLToPath(new URL('../../../database/001_init.sql', import.meta.url));
try {
  const sql = await readFile(migrationPath, 'utf8');
  await pool.query(sql);
  console.log('Database schema is up to date.');
} catch (error) {
  console.error('Database migration failed:', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
