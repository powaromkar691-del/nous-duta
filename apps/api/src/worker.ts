import { runAgent } from './services/agent.js';
import { closeDatabase } from './db.js';

try {
  console.log(`Starting scheduled Gmail agent run at ${new Date().toISOString()}`);
  const result = await runAgent('scheduled');
  console.log('Gmail agent run result:', result);
  if (result.status === 'failed') process.exitCode = 1;
} catch (error) {
  console.error('Scheduled Gmail agent run failed:', error);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
