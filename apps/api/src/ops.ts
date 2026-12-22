import { env } from './config.js';

export type OpsEvent = 'agent.run.partial' | 'agent.run.failed' | 'agent.oauth.unavailable';

export async function notifyOps(event: OpsEvent, details: Record<string, string | number | boolean | null>) {
  const endpoint = env.OPS_WEBHOOK_URL;
  if (!endpoint) return;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify({
        application: 'NousDūta',
        event,
        occurredAt: new Date().toISOString(),
        details
      }),
      signal: AbortSignal.timeout(5_000)
    });
    if (!response.ok) console.warn(`Operational notification endpoint returned HTTP ${response.status}.`);
  } catch (error) {
    console.warn('Operational notification could not be delivered:', error instanceof Error ? error.name : 'UnknownError');
  }
}
