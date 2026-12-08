import { z } from 'zod';
export { parseLegacyStoryState, resolveLegacyStoryState } from './legacy';
export * from './review';
import {
  STORY_EVENT_SOURCES,
  STORY_EVENT_STATUSES,
  STORY_THREAD_STATUSES,
} from '../../../types/story-line';

const id = z.string().trim().min(1).max(120);
export const eventIdParamSchema = z.object({ eventId: id });
export const threadIdParamSchema = z.object({ threadId: id });

export const storyEventQuerySchema = z.object({
  sourceType: z.enum(STORY_EVENT_SOURCES).optional(),
  meetingId: id.optional(),
  sceneId: id.optional(),
  threadId: id.optional(),
  status: z.enum(STORY_EVENT_STATUSES).optional(),
  keyword: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
  cursor: z.string().max(200).regex(/^\d{4}-\d{2}-\d{2}T[^|]+\|[^|]+$/, '游标格式无效').nullable().optional(),
});

export const storyThreadCreateSchema = z.object({
  title: z.string().trim().min(1).max(80),
  theme: z.string().trim().max(80).default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
});

export const storyThreadUpdateSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  theme: z.string().trim().max(80).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  status: z.enum(STORY_THREAD_STATUSES).optional(),
  cliffhanger: z.string().trim().max(500).nullable().optional(),
  expectedVersion: z.number().int().positive().optional(),
}).refine((value) => Object.keys(value).length > 0, '没有需要保存的线索修改');

export const storyThreadEventSchema = z.object({
  threadId: id.nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

export const storyEventForgetSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
  memoryAction: z.enum(['archive', 'delete']).optional(),
});

export const storyMigrationResultSchema = z.object({
  scanned: z.number().int().min(0),
  events: z.number().int().min(0),
  threads: z.number().int().min(0),
  links: z.number().int().min(0),
  skipped: z.number().int().min(0),
  alreadyMigrated: z.boolean(),
});

export type StoryEventQueryInput = z.infer<typeof storyEventQuerySchema>;
export type StoryThreadCreateInput = z.infer<typeof storyThreadCreateSchema>;
export type StoryThreadUpdateInput = z.infer<typeof storyThreadUpdateSchema>;
export type StoryThreadEventInput = z.infer<typeof storyThreadEventSchema>;
