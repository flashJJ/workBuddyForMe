import { z } from 'zod';

/** 恢复预检中的会议/故事等附加负载计数；旧归档缺省由恢复端补 0。 */
export const backupMeetingPrecheckCountsSchema = z.object({
  meetingMemorySettings: z.number().int().min(0).optional(),
  meetingMemoryBatches: z.number().int().min(0).optional(),
  meetingMemoryCandidates: z.number().int().min(0).optional(),
  meetingMemorySources: z.number().int().min(0).optional(),
  meetingMemoryGrants: z.number().int().min(0).optional(),
  meetingKnowledgeGrants: z.number().int().min(0).optional(),
  storyEvents: z.number().int().min(0).optional(),
  storyThreads: z.number().int().min(0).optional(),
  storyMigrations: z.number().int().min(0).optional(),
  storyReviews: z.number().int().min(0).optional(),
  storyReviewSources: z.number().int().min(0).optional(),
});
