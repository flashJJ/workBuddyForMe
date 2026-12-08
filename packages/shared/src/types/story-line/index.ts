import type { MemoryEvidence, MemoryStatus } from '../memory';
import type { MeetingMemoryEventType, MeetingMemorySourceView } from '../meeting-memory';

export { STORY_REVIEW_STATUSES } from './review';
export type {
  StoryReviewStatus,
  StoryReviewSource,
  StoryReview,
  StoryReviewPage,
  StoryReviewWeek,
} from './review';
export type {
  LegacyStoryState,
  LegacyStoryThread,
  LegacyStoryRecentEntry,
  LegacyStoryParseResult,
} from './legacy';

export const STORY_EVENT_SOURCES = ['meeting', 'performance'] as const;
export type StoryEventSource = (typeof STORY_EVENT_SOURCES)[number];

export const STORY_EVENT_STATUSES = ['active', 'forgotten'] as const;
export type StoryEventStatus = (typeof STORY_EVENT_STATUSES)[number];

export const STORY_THREAD_STATUSES = ['open', 'closed'] as const;
export type StoryThreadStatus = (typeof STORY_THREAD_STATUSES)[number];

export interface StoryEvent {
  id: string;
  sourceType: StoryEventSource;
  /** 全局稳定自然键：meeting:<memory>:<meeting>:<event> 或 performance:<scene>。 */
  sourceKey: string;
  sourceEventId: string;
  meetingId: string | null;
  sceneId: string | null;
  memoryId: string | null;
  threadId: string | null;
  eventType: MeetingMemoryEventType | 'scene';
  title: string;
  theme: string | null;
  tags: string[];
  cliffhanger: string | null;
  resolves: string | null;
  evidence: MemoryEvidence[];
  occurredAt: string;
  createdAt: string;
  updatedAt: string;
  status: StoryEventStatus;
  version: number;
}

export interface StoryThread {
  id: string;
  title: string;
  theme: string;
  tags: string[];
  status: StoryThreadStatus;
  cliffhanger: string | null;
  lastEventAt: string | null;
  /** 旧 KV 的 sceneIds 全量快照；新模型的主线索关联只看 story_events.thread_id。 */
  sourceSceneIds: string[];
  /** 旧 KV 的毫秒时间原值，供无损核对；新建线索为 null。 */
  legacyLastAt: number | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  migratedFrom: string | null;
}

export interface StoryEventView extends StoryEvent {
  /** 仅会议事件；随 memories 当前版本读取，不在故事表复制正文。 */
  memoryContent: string | null;
  memoryStatus: MemoryStatus | 'missing' | null;
  recipients: string[];
  sourceAvailable: boolean;
  sources?: MeetingMemorySourceView[];
}

export interface StoryEventPage {
  items: StoryEventView[];
  nextCursor: string | null;
  total?: number;
}

export interface StoryEventQuery {
  sourceType?: StoryEventSource;
  meetingId?: string;
  sceneId?: string;
  threadId?: string;
  status?: StoryEventStatus;
  afterOccurredAt?: string;
  beforeOccurredAt?: string;
  keyword?: string;
  limit?: number;
  cursor?: string | null;
}
