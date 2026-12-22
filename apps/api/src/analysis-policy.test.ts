import { describe, expect, it } from 'vitest';
import { normalizeAnalysis, type EmailAnalysis } from './analysis-policy.js';

const validProposal: EmailAnalysis = {
  category: 'work',
  priority: 'normal',
  summary: 'A colleague asks for a project update.',
  actionItems: ['Send the project status'],
  deadlines: [
    { item: 'Share the update', date: '2028-02-29' },
    { item: 'Invalid model date', date: '2026-02-29' }
  ],
  requiresReply: true,
  replyReason: 'A direct response is requested.',
  suggestedReply: 'Thanks. I will share the update shortly.',
  confidence: 0.92
};

const inbound = {
  isInbound: true,
  isBounce: false,
  labels: [] as string[],
  body: 'Could you send me the project update?'
};

describe('AI analysis policy', () => {
  it('keeps a sufficiently confident, inbound work reply proposal', () => {
    const result = normalizeAnalysis(validProposal, inbound);
    expect(result.requiresReply).toBe(true);
    expect(result.suggestedReply).toBe(validProposal.suggestedReply);
    expect(result.confidence).toBe(0.92);
  });

  it('suppresses replies for promotions, newsletters and notifications', () => {
    for (const category of ['promotion', 'newsletter', 'notification'] as const) {
      const result = normalizeAnalysis({ ...validProposal, category }, inbound);
      expect(result.requiresReply).toBe(false);
      expect(result.suggestedReply).toBe('');
    }
  });

  it('suppresses replies for spam, trash, promotions labels and drafts', () => {
    for (const label of ['SPAM', 'TRASH', 'CATEGORY_PROMOTIONS', 'DRAFT']) {
      const result = normalizeAnalysis(validProposal, { ...inbound, labels: [label] });
      expect(result.requiresReply).toBe(false);
      expect(result.suggestedReply).toBe('');
    }
  });

  it('suppresses non-inbound, bounce, empty-body and low-confidence proposals', () => {
    expect(normalizeAnalysis(validProposal, { ...inbound, isInbound: false }).requiresReply).toBe(false);
    expect(normalizeAnalysis(validProposal, { ...inbound, isBounce: true }).requiresReply).toBe(false);
    expect(normalizeAnalysis(validProposal, { ...inbound, body: '   ' }).requiresReply).toBe(false);
    expect(normalizeAnalysis({ ...validProposal, confidence: 0.64 }, inbound).requiresReply).toBe(false);
  });

  it('overrides bounce category and clamps confidence', () => {
    const result = normalizeAnalysis(
      { ...validProposal, confidence: 1.4 },
      { ...inbound, isBounce: true }
    );
    expect(result.category).toBe('bounce');
    expect(result.confidence).toBe(1);
    expect(result.suggestedReply).toBe('');
  });

  it('accepts real calendar dates and rejects impossible dates', () => {
    const result = normalizeAnalysis(validProposal, inbound);
    expect(result.deadlines).toEqual([
      { item: 'Share the update', date: '2028-02-29' },
      { item: 'Invalid model date', date: null }
    ]);
  });

  it('bounds and trims model-generated summary and action fields', () => {
    const result = normalizeAnalysis({
      ...validProposal,
      summary: `  ${'s'.repeat(1200)}  `,
      actionItems: ['   ' + 'a'.repeat(300), '  ', 'b'.repeat(5)]
    }, inbound);
    expect(result.summary.length).toBe(900);
    expect(result.actionItems).toEqual(['a'.repeat(240), 'b'.repeat(5)]);
  });
});
