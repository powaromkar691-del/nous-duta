import { z } from 'zod/v4';

export const emailAnalysisSchema = z.object({
  category: z.enum(['personal', 'work', 'academic', 'finance', 'shopping', 'travel', 'newsletter', 'promotion', 'notification', 'bounce', 'other']),
  priority: z.enum(['urgent', 'high', 'normal', 'low']),
  summary: z.string(),
  actionItems: z.array(z.string()),
  deadlines: z.array(z.object({ item: z.string(), date: z.string().nullable() })),
  requiresReply: z.boolean(),
  replyReason: z.string(),
  suggestedReply: z.string(),
  confidence: z.number()
});

export type EmailAnalysis = z.infer<typeof emailAnalysisSchema>;

export type AnalysisPolicyInput = {
  isInbound: boolean;
  isBounce: boolean;
  labels: string[];
  body: string;
};

/**
 * Apply deterministic business and safety rules after model parsing.
 * Model output is treated as a proposal, never as authority to send or mutate mail.
 */
export function normalizeAnalysis(value: EmailAnalysis, input: AnalysisPolicyInput): EmailAnalysis {
  const excluded = input.labels.some((label) =>
    ['SPAM', 'TRASH', 'CATEGORY_PROMOTIONS', 'DRAFT'].includes(label)
  );

  const result: EmailAnalysis = {
    category: input.isBounce ? 'bounce' : value.category,
    priority: value.priority,
    summary: value.summary.trim().slice(0, 900),
    actionItems: value.actionItems
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 8)
      .map((item) => item.slice(0, 240)),
    deadlines: value.deadlines.slice(0, 6).map((deadline) => {
      const candidate = deadline.date;
      const parsedDate = candidate && /^\d{4}-\d{2}-\d{2}$/.test(candidate)
        ? new Date(`${candidate}T00:00:00Z`)
        : null;
      const date = parsedDate &&
        !Number.isNaN(parsedDate.getTime()) &&
        parsedDate.toISOString().slice(0, 10) === candidate
        ? candidate
        : null;
      return { item: deadline.item.trim().slice(0, 200), date };
    }),
    requiresReply: value.requiresReply,
    replyReason: value.replyReason.trim().slice(0, 400),
    suggestedReply: value.suggestedReply.trim().slice(0, 5000),
    confidence: Math.min(1, Math.max(0, value.confidence))
  };

  const nonReplyCategories = ['promotion', 'newsletter', 'notification', 'bounce'];
  if (
    !input.isInbound ||
    input.isBounce ||
    excluded ||
    nonReplyCategories.includes(result.category) ||
    !input.body.trim() ||
    result.confidence < 0.65
  ) {
    result.requiresReply = false;
    result.suggestedReply = '';
  }

  if (!result.requiresReply) result.suggestedReply = '';
  return result;
}
