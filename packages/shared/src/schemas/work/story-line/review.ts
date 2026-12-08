import { z } from 'zod';
import { STORY_REVIEW_STATUSES } from '../../../types/story-line';

const id = z.string().trim().min(1).max(120);
export const reviewIdParamSchema = z.object({ reviewId: id });
export const storyWeekKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '周键必须是 YYYY-MM-DD');

export const storyReviewGenerateSchema = z.object({
  weekKey: storyWeekKeySchema,
  expectedVersion: z.number().int().positive().optional(),
}).strict();

export const storyReviewUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  content: z.string().trim().min(1).max(12000).optional(),
  expectedVersion: z.number().int().positive(),
}).strict().refine((value) => value.title !== undefined || value.content !== undefined, {
  message: '没有需要保存的回顾修改',
});

export const storyReviewActionSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
}).strict();

export const storyReviewQuerySchema = z.object({
  weekKey: storyWeekKeySchema.optional(),
  status: z.enum(STORY_REVIEW_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  beforeUpdatedAt: z.string().max(80).optional(),
}).strict();

export const storyRecallInputSchema = z.object({
  query: z.string().trim().max(100).optional(),
  weekKey: storyWeekKeySchema.optional(),
  threadId: id.optional(),
  limit: z.number().int().min(1).max(20).default(6),
}).strict();

export type StoryReviewGenerateInput = z.infer<typeof storyReviewGenerateSchema>;
export type StoryReviewUpdateInput = z.infer<typeof storyReviewUpdateSchema>;
export type StoryReviewQueryInput = z.infer<typeof storyReviewQuerySchema>;
export type StoryRecallInput = z.infer<typeof storyRecallInputSchema>;
