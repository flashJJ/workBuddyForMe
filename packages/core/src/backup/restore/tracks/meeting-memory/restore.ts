import { ApiError } from '@wbfm/shared/errors';
import type { DatabaseInstance } from '@wbfm/database';
import {
  meetingMemoryBatchSchema,
  meetingMemoryCandidateSchema,
  meetingMemoryGrantSchema,
  meetingMemorySettingSchema,
  meetingMemorySourceSchema,
} from './schemas';
import {
  replaceCandidateRecipients,
  restoreBatch,
  restoreCandidate,
  restoreSetting,
  retainImportedGrants,
} from './reconcile';
import { createImportedGrantTracker } from './grant-state';
import { parseGrants, restoreGrants } from './grants';

export interface MeetingMemoryPayloads {
  meetingMemorySettings: unknown[];
  meetingMemoryBatches: unknown[];
  meetingMemoryCandidates: unknown[];
  meetingMemorySources: unknown[];
  meetingMemoryGrants: unknown[];
  /** 从归档读取时五个文件必须都存在，才允许把空数组解释为“集合为空”。 */
  snapshotComplete?: boolean;
}

const SNAPSHOT_FILES = [
  'meetingMemorySettings.json', 'meetingMemoryBatches.json',
  'meetingMemoryCandidates.json', 'meetingMemorySources.json',
  'meetingMemoryGrants.json',
] as const;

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
    if (!Array.isArray(parsed)) throw new Error('not an array');
    return parsed;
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
    snapshotComplete: SNAPSHOT_FILES.every((name) => files.has(name)),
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
 * 全量/旧增量不覆盖既有行；新快照增量按版本推进，并只对归档覆盖的集合做减权/裁剪。
 */
export function restoreMeetingMemory(
  db: DatabaseInstance,
  payload: MeetingMemoryPayloads,
  restoredMemoryIds: ReadonlySet<string> = new Set(),
  options: {
    reconcile?: boolean; chainId?: string; full?: boolean; trackExistingGrants?: boolean;
  } = {},
): MeetingMemoryCounts {
  const counts = emptyMeetingMemoryCounts();
  // 直接构造 payload 的旧测试/调用方默认完整；从归档读取时由文件存在性显式标记。
  const snapshotComplete = payload.snapshotComplete !== false;
  const reconcile = options.reconcile === true && snapshotComplete;
  const isFullSnapshot = options.full === true && snapshotComplete;
  const trackExistingGrants = options.trackExistingGrants === true && snapshotComplete;
  const grantState = createImportedGrantTracker(db, options.chainId);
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
  const sourceMeetings = db.prepare(`SELECT meeting_id FROM meeting_memory_sources WHERE memory_id = ?`);
  const assistantExists = db.prepare(`SELECT 1 FROM assistants WHERE id = ?`);
  const insertSource = db.prepare(
    `INSERT OR IGNORE INTO meeting_memory_sources
       (id,memory_id,meeting_id,source_event_key,source_event_id,event_type,evidence_json,created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  );

  const settingResults = payload.meetingMemorySettings.map((raw) =>
    meetingMemorySettingSchema.safeParse(raw));
  for (const result of settingResults) {
    const d = result.success ? result.data : null;
    if (!d || !meetingExists.get(d.meetingId)) {
      counts.settings.skipped++;
      continue;
    }
    try {
      const changed = restoreSetting(db, d, reconcile);
      counts.settings[changed ? 'imported' : 'skipped']++;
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
      const changed = restoreBatch(db, d, reconcile);
      counts.batches[changed ? 'imported' : 'skipped']++;
    } catch {
      counts.batches.skipped++;
    }
  }

  const candidateResults = payload.meetingMemoryCandidates.map((raw) =>
    meetingMemoryCandidateSchema.safeParse(raw));
  const coveredMemoryIds = new Set<string>();
  for (const result of candidateResults) {
    const d = result.success ? result.data : null;
    if (!d || !meetingExists.get(d.meetingId)) {
      counts.candidates.skipped++;
      continue;
    }
    if (d.confirmedMemoryId) coveredMemoryIds.add(d.confirmedMemoryId);
    try {
      const write = restoreCandidate(db, d, reconcile);
      if (write === 'skipped') {
        counts.candidates.skipped++;
        continue;
      }
      if (d.recipientIds) {
        const recipientIds = d.recipientIds.filter((id) =>
          assistantExists.get(id) && isMeetingMember(d.meetingId, id));
        replaceCandidateRecipients(db, d.id, recipientIds, d.createdAt);
      }
      counts.candidates.imported++;
    } catch {
      counts.candidates.skipped++;
    }
  }

  const sourceResults = payload.meetingMemorySources.map((raw) =>
    meetingMemorySourceSchema.safeParse(raw));

  for (const result of sourceResults) {
    const d = result.success ? result.data : null;
    if (!d || !meetingExists.get(d.meetingId) || !memoryExists.get(d.memoryId)) {
      counts.sources.skipped++;
      continue;
    }
    coveredMemoryIds.add(d.memoryId);
    try {
      const stableId = d.id ?? `legacy:${d.memoryId}:${d.meetingId}:${d.sourceEventKey}`;
      const changed = insertSource.run(
        stableId, d.memoryId, d.meetingId, d.sourceEventKey, d.sourceEventId, d.eventType,
        JSON.stringify(d.evidence ?? []), d.createdAt ?? EPOCH,
      ).changes > 0;
      counts.sources[changed ? 'imported' : 'skipped']++;
    } catch {
      counts.sources.skipped++;
    }
  }

  const grants = parseGrants(payload.meetingMemoryGrants);
  const grantResult = restoreGrants({
    db, results: grants.results, restoredMemoryIds, trackExisting: trackExistingGrants,
    grantState, isMeetingMember, counts: counts.grants,
  });
  for (const memoryId of grantResult.coveredMemoryIds) coveredMemoryIds.add(memoryId);
  if ((reconcile || isFullSnapshot) && grants.complete) {
    const memoryIds = new Set(isFullSnapshot
      ? coveredMemoryIds
      : [...coveredMemoryIds, ...grantState.memoryIds()]);
    for (const memoryId of memoryIds) {
      if (restoredMemoryIds.has(memoryId) || grants.malformedMemoryIds.has(memoryId)) continue;
      const scope = (memoryScope.get(memoryId) as { scope: string } | undefined)?.scope;
      if (scope === 'meeting') {
        retainImportedGrants(
          db, memoryId, grantResult.allowed.get(memoryId) ?? new Set(), grantState.imported(memoryId),
        );
      }
    }
    if (isFullSnapshot) grantState.retainMemories(coveredMemoryIds);
  }
  grantState.save();

  return counts;
}

export function meetingMemoryTotal(counts: MeetingMemoryCounts): number {
  return Object.values(counts).reduce(
    (sum, group) => sum + group.imported + group.skipped,
    0,
  );
}
