import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const required = [
  'GMAIL_LIVE_TESTS', 'GMAIL_TEST_ACCOUNT_EMAIL', 'GMAIL_TEST_PROJECT_ID',
  'GMAIL_TEST_CLIENT_ID', 'GMAIL_TEST_CLIENT_SECRET', 'GMAIL_TEST_REDIRECT_URI',
  'GMAIL_TEST_REFRESH_TOKEN', 'GMAIL_TEST_DATABASE_URL'
];
const fail = (message) => {
  process.stderr.write(`Live Gmail test blocked: ${message}\n`);
  process.exit(1);
};
const missing = required.filter((name) => !process.env[name]);
if (missing.length) fail(`missing required variables: ${missing.join(', ')}`);
if (process.env.GMAIL_LIVE_TESTS !== '1') fail('set GMAIL_LIVE_TESTS=1 to opt in.');
if (process.env.GMAIL_TEST_DEDICATED_ACCOUNT !== 'YES') fail('GMAIL_TEST_DEDICATED_ACCOUNT=YES is required.');
if (process.env.GMAIL_TEST_DEDICATED_PROJECT !== 'YES') fail('GMAIL_TEST_DEDICATED_PROJECT=YES is required.');

let testDatabase;
try { testDatabase = new URL(process.env.GMAIL_TEST_DATABASE_URL); }
catch { fail('GMAIL_TEST_DATABASE_URL must be a valid PostgreSQL URL.'); }
if (!['postgres:', 'postgresql:'].includes(testDatabase.protocol)) fail('GMAIL_TEST_DATABASE_URL must use PostgreSQL.');
const databaseName = decodeURIComponent(testDatabase.pathname.replace(/^\//, ''));
if (!/test|testing|sandbox/i.test(databaseName)) fail('the dedicated database name must include test, testing, or sandbox.');
if (process.env.DATABASE_URL && process.env.DATABASE_URL === process.env.GMAIL_TEST_DATABASE_URL) {
  fail('the Gmail test database must not be the configured application database.');
}
if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_ID === process.env.GMAIL_TEST_CLIENT_ID) {
  fail('the Gmail test OAuth client must differ from the configured application OAuth client.');
}
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(process.env.GMAIL_TEST_ACCOUNT_EMAIL)) {
  fail('GMAIL_TEST_ACCOUNT_EMAIL must be a valid email address.');
}
if (!process.env.GMAIL_TEST_PROJECT_ID.trim()) fail('GMAIL_TEST_PROJECT_ID must identify the isolated Google Cloud project.');

const root = resolve(import.meta.dirname, '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const runId = process.env.GMAIL_TEST_RUN_ID || randomUUID().slice(0, 12);
const childEnv = {
  ...process.env,
  NODE_ENV: 'test',
  GMAIL_LIVE_TESTS: '1',
  GMAIL_TEST_RUN_ID: runId,
  DATABASE_URL: process.env.GMAIL_TEST_DATABASE_URL,
  GOOGLE_CLIENT_ID: process.env.GMAIL_TEST_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GMAIL_TEST_CLIENT_SECRET,
  GOOGLE_REDIRECT_URI: process.env.GMAIL_TEST_REDIRECT_URI,
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  SESSION_SECRET: randomBytes(32).toString('hex'),
  DASHBOARD_PASSWORD: 'Dedicated-Gmail-Live-Test-Only-Password',
  OPENAI_API_KEY: 'not-used-by-gmail-live-tests'
};
const execute = (args) => spawnSync(npm, args, {
  cwd: root, env: childEnv, stdio: 'inherit', shell: process.platform === 'win32'
});
const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 12);
const report = {
  testDate: new Date().toISOString(),
  commit: process.env.GITHUB_SHA || process.env.GIT_COMMIT || 'local-uncommitted',
  accountFingerprint: digest(process.env.GMAIL_TEST_ACCOUNT_EMAIL.toLowerCase()),
  projectFingerprint: digest(process.env.GMAIL_TEST_PROJECT_ID),
  databaseName,
  runId,
  scenarios: [
    'dedicated OAuth account identity check',
    'offline-consent authorization URL contract',
    'live refresh-token persistence',
    'synthetic Gmail Draft creation',
    'incremental History API synchronization',
    'Gmail Draft deletion event synchronization'
  ],
  result: 'not-run'
};
const reportPath = resolve(root, 'test-results/gmail-live-report.json');
await mkdir(resolve(root, 'test-results'), { recursive: true });
let exitCode = 1;
try {
  const migrated = execute(['run', 'db:migrate', '-w', '@nousduta/api']);
  if (migrated.status !== 0) throw new Error('The dedicated test database migration failed.');
  const tested = execute(['run', 'test', '-w', '@nousduta/api', '--', 'src/gmail.live.test.ts']);
  if (tested.status !== 0) throw new Error('The opt-in live Gmail integration suite failed.');
  report.result = 'passed';
  exitCode = 0;
} catch (error) {
  report.result = 'failed';
  report.failure = error instanceof Error ? error.message : 'Unknown test runner failure';
} finally {
  report.completedAt = new Date().toISOString();
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  process.stdout.write(`Live Gmail test report written to ${reportPath}\n`);
}
process.exitCode = exitCode;
