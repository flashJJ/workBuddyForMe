import { z } from 'zod';
import { STORY_REVIEW_STATUSES } from '../../../types/story-line';

const id = z.string().trim().min(1).max(120);
export const reviewIdParamSchema = z.object({ reviewId: id });
export const storyWeekKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '周键必须是 YYYY-MM-DD')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year!, month! - 1, day!));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1
      && date.getUTCDate() === day && date.getUTCDay() === 1;
  }, '周键必须是本地周一的 YYYY-MM-DD 日期');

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
  assistantId: id.optional(),
  weekKey: storyWeekKeySchema.optional(),
  status: z.enum(STORY_REVIEW_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  beforeUpdatedAt: z.string().max(200).optional(),
}).strict();

export const storyRecallInputSchema = z.object({
  query: z.string().trim().max(100).optional(),
  weekKey: storyWeekKeySchema.optional(),
  threadId: id.optional(),
  limit: z.number().int().min(1).max(20).default(6),
}).strict();

export type StoryReviewGenerateInput = z.infer<typeof storyReviewGenerateSchema>;
export type StoryReviewUpdateInput = z.infer<typeof storyReviewUpdateSchema>;
export type StoryReviewQueryInput = Omit<z.infer<typeof storyReviewQuerySchema>, 'assistantId'>;
export type StoryRecallInput = z.infer<typeof storyRecallInputSchema>;
