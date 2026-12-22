import { z } from 'zod';
import {
  MEETING_ACTION_ITEM_SOURCES,
  MEETING_ACTION_ITEM_STATUSES,
} from '@wbfm/shared/schemas';
import { ApiError } from '@wbfm/shared/errors';
import {
  readMeetingMemoryPayloads,
  type MeetingMemoryCounts,
  type MeetingMemoryPayloads,
} from '../meeting-memory/restore';
import type { WorkspaceBackupPayload } from '../restore-workspace';
import type { StoryLineRestoreCounts, StoryLineRestorePayload } from '../story-line';

export const conclusionSchema = z.object({
  meetingId: z.string().min(1),
  summary: z.string(),
  decisions: z.array(z.string()),
  openQuestions: z.array(z.string()),
  modelId: z.string().nullable().optional(),
  generatedAt: z.string().min(1),
  editedAt: z.string().nullable().optional(),
});

export const actionItemSchema = z.object({
  id: z.string().min(1),
  meetingId: z.string().min(1),
  content: z.string().min(1),
  ownerLabel: z.string().optional(),
  ownerMemberId: z.string().nullable().optional(),
  dueAt: z.string().nullable().optional(),
  status: z.enum(MEETING_ACTION_ITEM_STATUSES),
  source: z.enum(MEETING_ACTION_ITEM_SOURCES),
  sourceTurnId: z.string().nullable().optional(),
  linkedReminderId: z.string().nullable().optional(),
  linkedFlowRunId: z.string().nullable().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export interface ProvenanceTrackPayloads {
  memories: unknown[];
  meetingConclusions: unknown[];
  meetingActionItems: unknown[];
  workspace: WorkspaceBackupPayload;
  /** v11；直接调用旧测试夹具时可省略，按空数组处理 */
  meetingMemory?: MeetingMemoryPayloads;
  /** v7.3：缺文件 undefined = 旧档，不覆盖目标库授权；空数组 = 明确空快照 */
  meetingKnowledgeGrants?: unknown[];
  storyLine?: StoryLineRestorePayload;
}

export interface ProvenanceRestoreCounts {
  memories: { imported: number; skipped: number };
  meetingConclusions: { imported: number; skipped: number };
  meetingActionItems: { imported: number; skipped: number };
  workspace: { imported: number; skipped: number };
  /** v11；旧调用方手工构造计数时可省略 */
  meetingMemory?: MeetingMemoryCounts;
  meetingKnowledge?: { imported: number; skipped: number };
  storyLine?: StoryLineRestoreCounts;
}

function readArray(buf: Buffer | undefined, filename: string): unknown[] {
  if (!buf) return [];
  try {
    const parsed = JSON.parse(buf.toString('utf-8')) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    throw new ApiError('VALIDATION_ERROR', `${filename} 解析失败，归档可能已损坏`);
  }
}

export function readProvenancePayloads(files: ReadonlyMap<string, Buffer>): ProvenanceTrackPayloads {
  return {
    memories: readArray(files.get('memories.json'), 'memories.json'),
    meetingConclusions: readArray(files.get('meetingConclusions.json'), 'meetingConclusions.json'),
    meetingActionItems: readArray(files.get('meetingActionItems.json'), 'meetingActionItems.json'),
    workspace: readWorkspace(files.get('memoryWorkspace.json')),
    meetingMemory: readMeetingMemoryPayloads(files),
    meetingKnowledgeGrants: files.has('meetingKnowledgeGrants.json')
      ? readArray(files.get('meetingKnowledgeGrants.json'), 'meetingKnowledgeGrants.json')
      : undefined,
    storyLine: {
      events: readArray(files.get('storyEvents.json'), 'storyEvents.json'),
      threads: readArray(files.get('storyThreads.json'), 'storyThreads.json'),
      migrations: readArray(files.get('storyMigrations.json'), 'storyMigrations.json'),
      reviews: readArray(files.get('storyReviews.json'), 'storyReviews.json'),
      reviewSources: readArray(files.get('storyReviewSources.json'), 'storyReviewSources.json'),
    },
  };
}

function readWorkspace(buf: Buffer | undefined): WorkspaceBackupPayload {
  const empty: WorkspaceBackupPayload = {
    nodes: [],
    revisions: [],
    links: [],
    reviews: [],
    events: [],
  };
  if (!buf) return empty;
  try {
    const parsed = JSON.parse(buf.toString('utf-8')) as Partial<WorkspaceBackupPayload>;
    return {
      nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
      revisions: Array.isArray(parsed.revisions) ? parsed.revisions : [],
      links: Array.isArray(parsed.links) ? parsed.links : [],
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
    };
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'memoryWorkspace.json 解析失败，归档可能已损坏');
  }
}
