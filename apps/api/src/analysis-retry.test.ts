import { describe, expect, it } from 'vitest';
import { getAnalysisRetryDelayMs, MAX_ANALYSIS_ATTEMPTS } from './analysis-retry.js';

describe('per-email analysis retry policy', () => {
  it('uses bounded exponential backoff', () => {
    expect(getAnalysisRetryDelayMs(1)).toBe(5 * 60 * 1000);
    expect(getAnalysisRetryDelayMs(2)).toBe(10 * 60 * 1000);
    expect(getAnalysisRetryDelayMs(3)).toBe(20 * 60 * 1000);
    expect(getAnalysisRetryDelayMs(4)).toBe(40 * 60 * 1000);
  });

  it('moves the fifth failed attempt to the dead-letter state', () => {
    expect(MAX_ANALYSIS_ATTEMPTS).toBe(5);
    expect(getAnalysisRetryDelayMs(5)).toBeNull();
  });

  it('rejects invalid attempt numbers', () => {
    for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => getAnalysisRetryDelayMs(value)).toThrow(RangeError);
    }
  });
});
