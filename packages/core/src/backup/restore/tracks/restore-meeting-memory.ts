import { ApiError } from '@wbfm/shared/errors';
import type { DatabaseInstance } from '@wbfm/database';
import {
  meetingMemoryBatchSchema,
  meetingMemoryCandidateSchema,
  meetingMemoryGrantSchema,
  meetingMemorySettingSchema,
  meetingMemorySourceSchema,
} from './restore-meeting-memory-schemas';

export interface MeetingMemoryPayloads {
  meetingMemorySettings: unknown[];
  meetingMemoryBatches: unknown[];
  meetingMemoryCandidates: unknown[];
  meetingMemorySources: unknown[];
  meetingMemoryGrants: unknown[];
}

export type MeetingMemoryKind = 'settings' | 'batches' | 'candidates' | 'sources' | 'grants';
export type MeetingMemoryCounts = Record<
  MeetingMemoryKind,
  { imported: number; skipped: number }
>;

const EPOCH = '1970-01-01T00:00:00.000Z';

export function emptyMeetingMemoryPayloads(): MeetingMemoryPayloads {
  return {
    meetingMemorySettings: [],
    meetingMemoryBatches: [],
    meetingMemoryCandidates: [],
    meetingMemorySources: [],
    meetingMemoryGrants: [],
  };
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

/** v11 缺任一文件均按空数组；v10 及更早整组为空。 */
export function readMeetingMemoryPayloads(
  files: ReadonlyMap<string, Buffer>,
): MeetingMemoryPayloads {
  return {
    meetingMemorySettings: readArray(files.get('meetingMemorySettings.json'), 'meetingMemorySettings.json'),
    meetingMemoryBatches: readArray(files.get('meetingMemoryBatches.json'), 'meetingMemoryBatches.json'),
    meetingMemoryCandidates: readArray(files.get('meetingMemoryCandidates.json'), 'meetingMemoryCandidates.json'),
    meetingMemorySources: readArray(files.get('meetingMemorySources.json'), 'meetingMemorySources.json'),
    meetingMemoryGrants: readArray(files.get('meetingMemoryGrants.json'), 'meetingMemoryGrants.json'),
  };
}

export function emptyMeetingMemoryCounts(): MeetingMemoryCounts {
  return {
    settings: { imported: 0, skipped: 0 },
    batches: { imported: 0, skipped: 0 },
    candidates: { imported: 0, skipped: 0 },
    sources: { imported: 0, skipped: 0 },
    grants: { imported: 0, skipped: 0 },
  };
}

/**
 * 须在会议与长期记忆恢复后、同一事务内调用。
 * 主行不覆盖目标库；只有首次真正插入候选时才恢复其接收者，避免给既有/冲突候选扩权。
 */
export function restoreMeetingMemory(
  db: DatabaseInstance,
  payload: MeetingMemoryPayloads,
  restoredMemoryIds: ReadonlySet<string> = new Set(),
): MeetingMemoryCounts {
  const counts = emptyMeetingMemoryCounts();
  const meetingExists = db.prepare(`SELECT 1 FROM meetings WHERE id = ?`);
  const meetingMembers = db.prepare(`SELECT member_ids FROM meetings WHERE id = ?`);
  const memberCache = new Map<string, Set<string>>();
  const isMeetingMember = (meetingId: string, assistantId: string): boolean => {
    let members = memberCache.get(meetingId);
    if (!members) {
      const row = meetingMembers.get(meetingId) as { member_ids: string } | undefined;
      try {
        const parsed: unknown = row ? JSON.parse(row.member_ids) : [];
        members = new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
      } catch {
        members = new Set();
      }
      memberCache.set(meetingId, members);
    }
    return members.has(assistantId);
  };
  const memoryExists = db.prepare(`SELECT 1 FROM memories WHERE id = ?`);
  const memoryScope = db.prepare(`SELECT scope FROM memories WHERE id = ?`);
  const sourceMeetings = db.prepare(
    `SELECT meeting_id FROM meeting_memory_sources WHERE memory_id = ?`,
  );
  const assistantExists = db.prepare(`SELECT 1 FROM assistants WHERE id = ?`);
  const insertSetting = db.prepare(
    `INSERT OR IGNORE INTO meeting_memory_settings
       (meeting_id,read_enabled,capture_enabled,updated_at) VALUES (?,?,?,?)`,
  );
  const insertBatch = db.prepare(
    `INSERT OR IGNORE INTO meeting_memory_batches
       (id,meeting_id,status,trigger_kind,result_version,source_fingerprint,error,created_at,completed_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  );
  const insertCandidate = db.prepare(
    `INSERT OR IGNORE INTO meeting_memory_candidates(
       id,batch_id,meeting_id,source_event_key,source_event_id,event_type,kind,content,
       importance,confidence,subject_key,evidence_json,selected,status,edit_version,
       confirmed_memory_id,confirmation_key,confirmation_action,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const insertRecipient = db.prepare(
    `INSERT OR IGNORE INTO meeting_memory_candidate_grants(candidate_id,assistant_id,created_at)
     VALUES (?,?,?)`,
  );
  const insertSource = db.prepare(
    `INSERT OR IGNORE INTO meeting_memory_sources
       (id,memory_id,meeting_id,source_event_key,source_event_id,event_type,evidence_json,created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  );
  const insertGrant = db.prepare(
    `INSERT OR IGNORE INTO meeting_memory_grants(memory_id,assistant_id,created_at)
     VALUES (?,?,?)`,
  );
  for (const raw of payload.meetingMemorySettings) {
    const parsed = meetingMemorySettingSchema.safeParse(raw);
    const d = parsed.success ? parsed.data : null;
    if (!d || !meetingExists.get(d.meetingId)) {
      counts.settings.skipped++;
      continue;
    }
    try {
      const result = insertSetting.run(
        d.meetingId, d.readEnabled ? 1 : 0, d.captureEnabled ? 1 : 0, d.updatedAt ?? EPOCH,
      );
      counts.settings[result.changes > 0 ? 'imported' : 'skipped']++;
    } catch {
      counts.settings.skipped++;
    }
  }

  for (const raw of payload.meetingMemoryBatches) {
    const parsed = meetingMemoryBatchSchema.safeParse(raw);
    const d = parsed.success ? parsed.data : null;
    if (!d || !meetingExists.get(d.meetingId)) {
      counts.batches.skipped++;
      continue;
    }
    try {
      const result = insertBatch.run(
        d.id, d.meetingId, d.status, d.trigger, d.resultVersion, d.sourceFingerprint,
        d.error ?? null, d.createdAt, d.completedAt ?? null,
      );
      counts.batches[result.changes > 0 ? 'imported' : 'skipped']++;
    } catch {
      counts.batches.skipped++;
    }
  }

  for (const raw of payload.meetingMemoryCandidates) {
    const parsed = meetingMemoryCandidateSchema.safeParse(raw);
    const d = parsed.success ? parsed.data : null;
    if (!d || !meetingExists.get(d.meetingId)) {
      counts.candidates.skipped++;
      continue;
    }
    try {
      const result = insertCandidate.run(
        d.id, d.batchId, d.meetingId, d.sourceEventKey, d.sourceEventId, d.eventType, d.kind,
        d.content, d.importance, d.confidence, d.subjectKey ?? null,
        JSON.stringify(d.evidence ?? []), d.selected ? 1 : 0, d.status ?? 'ready',
        d.editVersion ?? 1, d.confirmedMemoryId ?? null, d.confirmationKey ?? null,
        d.confirmationAction ?? null, d.createdAt, d.updatedAt,
      );
      if (result.changes === 0) {
        counts.candidates.skipped++;
        continue;
      }
      for (const assistantId of new Set(d.recipientIds ?? [])) {
        if (assistantExists.get(assistantId) && isMeetingMember(d.meetingId, assistantId)) {
          insertRecipient.run(d.id, assistantId, d.createdAt);
        }
      }
      counts.candidates.imported++;
    } catch {
      counts.candidates.skipped++;
    }
  }

  for (const raw of payload.meetingMemorySources) {
    const parsed = meetingMemorySourceSchema.safeParse(raw);
    const d = parsed.success ? parsed.data : null;
    if (!d || !meetingExists.get(d.meetingId) || !memoryExists.get(d.memoryId)) {
      counts.sources.skipped++;
      continue;
    }
    try {
      const stableId = d.id ?? `legacy:${d.memoryId}:${d.meetingId}:${d.sourceEventKey}`;
      const result = insertSource.run(
        stableId, d.memoryId, d.meetingId, d.sourceEventKey, d.sourceEventId, d.eventType,
        JSON.stringify(d.evidence ?? []), d.createdAt ?? EPOCH,
      );
      counts.sources[result.changes > 0 ? 'imported' : 'skipped']++;
    } catch {
      counts.sources.skipped++;
    }
  }

  for (const raw of payload.meetingMemoryGrants) {
    const parsed = meetingMemoryGrantSchema.safeParse(raw);
    const d = parsed.success ? parsed.data : null;
    const scope = d
      ? (memoryScope.get(d.memoryId) as { scope: string } | undefined)?.scope
      : undefined;
    const meetings = d
      ? (sourceMeetings.all(d.memoryId) as Array<{ meeting_id: string }>)
      : [];
    const coveredBySource = meetings.some((row) => isMeetingMember(row.meeting_id, d!.assistantId));
    if (
      !d || !restoredMemoryIds.has(d.memoryId) || scope !== 'meeting'
      || !assistantExists.get(d.assistantId) || !coveredBySource
    ) {
      counts.grants.skipped++;
      continue;
    }
    try {
      const result = insertGrant.run(d.memoryId, d.assistantId, d.createdAt ?? EPOCH);
      counts.grants[result.changes > 0 ? 'imported' : 'skipped']++;
    } catch {
      counts.grants.skipped++;
    }
  }

  return counts;
}

export function meetingMemoryTotal(counts: MeetingMemoryCounts): number {
  return Object.values(counts).reduce(
    (sum, group) => sum + group.imported + group.skipped,
    0,
  );
}
