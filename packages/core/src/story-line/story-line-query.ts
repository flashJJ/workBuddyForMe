import {
  createMeetingMemorySourceRepo,
  createMemoryRepository,
  createMeetingRepository,
  createStoryEventRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import type { StoryEvent, StoryEventPage, StoryEventQuery, StoryEventView } from '@wbfm/shared/types';
import { listMeetingSourceAvailability } from '../meeting/memory/meeting-source-availability';

export interface StoryViewer {
  /** assistant=内部检索；user=管理界面，可读取当前记忆正文与接收者。 */
  viewer: 'user' | 'assistant';
  assistantId?: string;
  /** 仅会议场景传入当前所有启用成员；undefined 表示普通单聊。 */
  meetingMemberIds?: string[];
}

function decodeCursor(cursor: string | null | undefined): { beforeOccurredAt?: string; beforeId?: string } {
  if (!cursor) return {};
  const separator = cursor.lastIndexOf('|');
  if (separator <= 0 || separator === cursor.length - 1) return {};
  return {
    beforeOccurredAt: cursor.slice(0, separator),
    beforeId: cursor.slice(separator + 1),
  };
}

export function createStoryLineQuery(
  db: DatabaseInstance,
  resolvePerformanceAvailable?: (sceneId: string) => boolean,
) {
  const events = createStoryEventRepo(db);
  const memories = createMemoryRepository(db);
  const sources = createMeetingMemorySourceRepo(db);
  const meetings = createMeetingRepository(db);

  function enrich(event: StoryEvent, viewer: StoryViewer): StoryEventView {
    const memory = event.memoryId ? memories.findById(event.memoryId) : null;
    const eventSources = event.sourceType === 'meeting' && event.memoryId
      ? sources.listByMemory(event.memoryId).filter((source) =>
          source.meetingId === event.meetingId && source.sourceEventId === event.sourceEventId)
      : [];
    const sourceViews = viewer.viewer === 'user'
      ? listMeetingSourceAvailability(db, eventSources)
      : [];
    const recipients = viewer.viewer === 'user' && event.memoryId
      ? sources.listGrants(event.memoryId).map((grant) => grant.assistantId)
      : [];
    return {
      ...event,
      memoryContent: memory?.content ?? null,
      memoryStatus: event.memoryId ? memory?.status ?? 'missing' : null,
      recipients,
      sourceAvailable: event.sourceType === 'meeting'
        ? Boolean(meetings.findById(event.meetingId ?? ''))
        : resolvePerformanceAvailable?.(event.sceneId ?? '') ?? Boolean(event.sceneId),
      ...(viewer.viewer === 'user' ? { sources: sourceViews } : {}),
    };
  }

  function list(
    query: StoryEventQuery & { eventIds?: string[] } = {},
    viewer: StoryViewer = { viewer: 'user' },
  ): StoryEventPage {
    const result = events.list({
      ...query,
      ...decodeCursor(query.cursor),
    }, viewer.viewer === 'assistant' ? {
      assistantId: viewer.assistantId,
      ...(viewer.meetingMemberIds !== undefined
        ? { meetingMemberIds: viewer.meetingMemberIds }
        : {}),
    } : undefined);
    return { items: result.items.map((event) => enrich(event, viewer)), nextCursor: result.nextCursor };
  }

  return { list };
}
