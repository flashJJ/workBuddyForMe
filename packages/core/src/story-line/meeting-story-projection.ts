import { createHash } from 'node:crypto';
import {
  createMeetingMemorySourceRepo,
  createStoryEventRepo,
  type DatabaseInstance,
  type MeetingMemorySourceRecord,
} from '@wbfm/database';

const PROJECTION_VERSION = 'meeting-sources:v1';

/** 会议事件只保存会议/来源引用与证据，不复制 memories.content。 */
export function createMeetingStoryProjection(db: DatabaseInstance) {
  const events = createStoryEventRepo(db);
  const sources = createMeetingMemorySourceRepo(db);

  function meeting(meetingId: string): { topic: string; occurredAt: string } | null {
    const row = db.prepare(`SELECT topic,created_at,finished_at FROM meetings WHERE id=?`)
      .get(meetingId) as { topic: string; created_at: string; finished_at: string | null } | undefined;
    return row ? { topic: row.topic, occurredAt: row.finished_at ?? row.created_at } : null;
  }

  function sourceKey(source: MeetingMemorySourceRecord): string {
    return `${source.memoryId}:${source.meetingId}:${source.sourceEventKey}`;
  }

  function ingest(source: MeetingMemorySourceRecord, now = new Date().toISOString()) {
    const key = sourceKey(source);
    const id = `meeting:${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
    const current = meeting(source.meetingId);
    return events.insert({
      id,
      sourceType: 'meeting',
      sourceKey: key,
      sourceEventId: source.sourceEventId,
      meetingId: source.meetingId,
      memoryId: source.memoryId,
      eventType: source.eventType,
      title: current?.topic || source.meetingId,
      theme: null,
      tags: [source.eventType],
      evidence: source.evidence,
      occurredAt: current?.occurredAt ?? source.createdAt,
      createdAt: source.createdAt,
      updatedAt: now,
    });
  }

  function ingestMemorySources(memoryId: string, now = new Date().toISOString()): number {
    let inserted = 0;
    for (const source of sources.listByMemory(memoryId)) {
      if (ingest(source, now).inserted) inserted += 1;
    }
    return inserted;
  }

  function backfill(now = new Date().toISOString()): { scanned: number; events: number } {
    const all = sources.listAll();
    let inserted = 0;
    const run = db.transaction(() => {
      for (const source of all) if (ingest(source, now).inserted) inserted += 1;
      db.prepare(
        `INSERT OR REPLACE INTO story_migrations(id,applied_at,summary_json) VALUES (?,?,?)`,
      ).run(PROJECTION_VERSION, now, JSON.stringify({ scanned: all.length, events: inserted }));
    });
    run();
    return { scanned: all.length, events: inserted };
  }

  return { ingest, ingestMemorySources, backfill, sourceKey, PROJECTION_VERSION };
}

export type MeetingStoryProjection = ReturnType<typeof createMeetingStoryProjection>;
