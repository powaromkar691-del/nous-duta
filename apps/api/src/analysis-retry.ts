export const MAX_ANALYSIS_ATTEMPTS = 5;
const INITIAL_RETRY_DELAY_MS = 5 * 60 * 1000;
const MAX_RETRY_DELAY_MS = 24 * 60 * 60 * 1000;

/**
 * Exponential backoff for individual email failures.
 * Attempts 1–4 are retried with a capped delay; attempt 5 is dead-lettered
 * until a user explicitly requests a retry.
 */
export function getAnalysisRetryDelayMs(attemptNumber: number): number | null {
  if (!Number.isSafeInteger(attemptNumber) || attemptNumber < 1) {
    throw new RangeError('attemptNumber must be a positive integer.');
  }
  if (attemptNumber >= MAX_ANALYSIS_ATTEMPTS) return null;
  return Math.min(
    MAX_RETRY_DELAY_MS,
    INITIAL_RETRY_DELAY_MS * (2 ** (attemptNumber - 1))
  );
}
