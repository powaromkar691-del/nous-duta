import { runAgent } from './services/agent.js';
import { closeDatabase } from './db.js';

try {
  console.log(`Starting scheduled Gmail agent run at ${new Date().toISOString()}`);
  const result = await runAgent('scheduled');
  console.log('Gmail agent run result:', result);
  if (result.status === 'failed' || result.status === 'partial') {
    // A partial run leaves failed messages queued. Mark the cron execution as unsuccessful
    // so it is visible in Render's run history; the next scheduled run will retry them.
    process.exitCode = 1;
  }
} catch (error) {
  console.error('Scheduled Gmail agent run failed:', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
