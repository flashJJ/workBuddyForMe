import type { StoryReview, StoryReviewStatus } from '@wbfm/shared/types';

export interface ReviewRow {
  id: string;
  assistant_id: string;
  week_key: string;
  week_start: string;
  week_end: string;
  status: StoryReviewStatus;
  title: string;
  content: string;
  version: number;
  generation_json: string;
  invalid_reason: string | null;
  created_at: string;
  updated_at: string;
  confirmed_at: string | null;
  discarded_at: string | null;
}

export interface StoryReviewInsert {
  id: string;
  assistantId: string;
  weekKey: string;
  weekStart: string;
  weekEnd: string;
  status: StoryReviewStatus;
  title?: string;
  content?: string;
  generation?: StoryReview['generation'];
  createdAt: string;
  updatedAt: string;
}

export interface StoryReviewPatch {
  status?: StoryReviewStatus;
  title?: string;
  content?: string;
  invalidReason?: string | null;
  generation?: StoryReview['generation'];
  confirmedAt?: string | null;
  discardedAt?: string | null;
  updatedAt: string;
  expectedVersion?: number;
}

export function parseGeneration(raw: string): StoryReview['generation'] {
  try { return JSON.parse(raw) as StoryReview['generation']; } catch { return {}; }
}
