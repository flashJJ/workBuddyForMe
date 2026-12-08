import { randomUUID } from 'node:crypto';
import {
  createMeetingMemorySourceRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import type { MeetingMemoryEventType, MemoryEvidence } from '@wbfm/shared/types';
import { createMeetingStoryProjection } from './meeting-story-projection';

export interface ConfirmedMeetingSource {
  memoryId: string;
  meetingId: string;
  sourceEventKey: string;
  sourceEventId: string;
  eventType: MeetingMemoryEventType;
  evidence: MemoryEvidence[];
}

/** 在记忆确认事务内同时写来源与故事投影；包含 supersede 复制来的历史来源。 */
export function recordConfirmedMeetingSource(
  db: DatabaseInstance,
  input: ConfirmedMeetingSource,
  now = new Date().toISOString(),
): void {
  createMeetingMemorySourceRepo(db).addSource({ id: randomUUID(), ...input, createdAt: now });
  createMeetingStoryProjection(db).ingestMemorySources(input.memoryId, now);
}
