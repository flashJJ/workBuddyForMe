export const STORY_REVIEW_STATUSES = [
  'generating',
  'draft',
  'confirmed',
  'discarded',
  'invalidated',
  'failed',
] as const;
export type StoryReviewStatus = (typeof STORY_REVIEW_STATUSES)[number];

export interface StoryReviewSource {
  eventId: string;
  memoryId: string | null;
  sourceKey: string;
  meetingId: string | null;
}

export interface StoryReview {
  id: string;
  assistantId: string;
  weekKey: string;
  weekStart: string;
  weekEnd: string;
  status: StoryReviewStatus;
  title: string;
  content: string;
  version: number;
  generation: {
    model?: string | null;
    truncated?: boolean;
    omittedEvents?: number;
    errorCode?: string | null;
    sourceCount?: number;
    sourceDigest?: string;
    sourceDigestAlgorithm?: 'sha256';
  };
  invalidReason: string | null;
  sources: StoryReviewSource[];
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  discardedAt: string | null;
}

export interface StoryReviewPage {
  items: StoryReview[];
  nextCursor: string | null;
}

export interface StoryReviewWeek {
  weekKey: string;
  weekStart: string;
  weekEnd: string;
}
