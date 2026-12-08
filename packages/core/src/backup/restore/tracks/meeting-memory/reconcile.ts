import type { DatabaseInstance } from '@wbfm/database';
import type {
  MeetingMemoryBatchEntry,
  MeetingMemoryCandidateEntry,
  MeetingMemorySettingEntry,
} from './schemas';

/** 增量快照只推进较新的设置，不用旧备份覆盖目标库的新开关。 */
export function restoreSetting(
  db: DatabaseInstance,
  d: MeetingMemorySettingEntry,
  reconcile: boolean,
): boolean {
  if (!reconcile) {
    return db.prepare(
      `INSERT OR IGNORE INTO meeting_memory_settings
         (meeting_id,read_enabled,capture_enabled,updated_at) VALUES (?,?,?,?)`,
    ).run(
      d.meetingId, d.readEnabled ? 1 : 0, d.captureEnabled ? 1 : 0,
      d.updatedAt ?? '1970-01-01T00:00:00.000Z',
    ).changes > 0;
  }
  return db.prepare(
    `INSERT INTO meeting_memory_settings(meeting_id,read_enabled,capture_enabled,updated_at)
     VALUES (?,?,?,?) ON CONFLICT(meeting_id) DO UPDATE SET
       read_enabled=excluded.read_enabled, capture_enabled=excluded.capture_enabled,
       updated_at=excluded.updated_at
     WHERE excluded.updated_at >= meeting_memory_settings.updated_at`,
  ).run(
    d.meetingId, d.readEnabled ? 1 : 0, d.captureEnabled ? 1 : 0,
    d.updatedAt ?? '1970-01-01T00:00:00.000Z',
  ).changes > 0;
}

/** 批次没有编辑版本：只允许归档终态收敛本地 generating/failed，不把终态回退为生成中。 */
export function restoreBatch(
  db: DatabaseInstance,
  d: MeetingMemoryBatchEntry,
  reconcile: boolean,
): boolean {
  const inserted = db.prepare(
    `INSERT OR IGNORE INTO meeting_memory_batches
       (id,meeting_id,status,trigger_kind,result_version,source_fingerprint,error,created_at,completed_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(
    d.id, d.meetingId, d.status, d.trigger, d.resultVersion, d.sourceFingerprint,
    d.error ?? null, d.createdAt, d.completedAt ?? null,
  );
  if (inserted.changes > 0 || !reconcile || d.status === 'generating') return inserted.changes > 0;
  const updated = db.prepare(
    `UPDATE meeting_memory_batches
        SET status=?, error=?, completed_at=?
      WHERE id=? AND (
        status='generating'
        OR (status='failed' AND ?='ready' AND COALESCE(completed_at,'') <= ?)
      )`,
  ).run(
    d.status, d.error ?? null, d.completedAt ?? null, d.id,
    d.status, d.completedAt ?? '',
  );
  return updated.changes > 0;
}

export type CandidateWriteResult = 'inserted' | 'updated' | 'skipped';

/** 候选以 editVersion 为单调版本；相同/更旧版本不覆盖目标库的本地编辑。 */
export function restoreCandidate(
  db: DatabaseInstance,
  d: MeetingMemoryCandidateEntry,
  reconcile: boolean,
): CandidateWriteResult {
  const current = db.prepare(
    `SELECT edit_version FROM meeting_memory_candidates WHERE id = ?`,
  ).get(d.id) as { edit_version: number } | undefined;
  const values = [
    d.batchId, d.meetingId, d.sourceEventKey, d.sourceEventId, d.eventType, d.kind,
    d.content, d.importance, d.confidence, d.subjectKey ?? null,
    JSON.stringify(d.evidence ?? []), d.selected ? 1 : 0, d.status ?? 'ready',
    d.editVersion ?? 1, d.confirmedMemoryId ?? null, d.confirmationKey ?? null,
    d.confirmationAction ?? null, d.createdAt, d.updatedAt,
  ] as const;
  if (!current) {
    db.prepare(
      `INSERT INTO meeting_memory_candidates(
         id,batch_id,meeting_id,source_event_key,source_event_id,event_type,kind,content,
         importance,confidence,subject_key,evidence_json,selected,status,edit_version,
         confirmed_memory_id,confirmation_key,confirmation_action,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(d.id, ...values);
    return 'inserted';
  }
  if (!reconcile || (d.editVersion ?? 1) <= current.edit_version) return 'skipped';
  const updated = db.prepare(
    `UPDATE meeting_memory_candidates SET
       batch_id=?,meeting_id=?,source_event_key=?,source_event_id=?,event_type=?,kind=?,content=?,
       importance=?,confidence=?,subject_key=?,evidence_json=?,selected=?,status=?,edit_version=?,
       confirmed_memory_id=?,confirmation_key=?,confirmation_action=?,created_at=?,updated_at=?
     WHERE id=? AND edit_version < ?`,
  ).run(...values, d.id, d.editVersion ?? 1);
  return updated.changes > 0 ? 'updated' : 'skipped';
}

export function replaceCandidateRecipients(
  db: DatabaseInstance,
  candidateId: string,
  assistantIds: string[],
  createdAt: string,
): void {
  db.prepare(`DELETE FROM meeting_memory_candidate_grants WHERE candidate_id = ?`).run(candidateId);
  const insert = db.prepare(
    `INSERT OR IGNORE INTO meeting_memory_candidate_grants(candidate_id,assistant_id,created_at)
     VALUES (?,?,?)`,
  );
  for (const assistantId of new Set(assistantIds)) insert.run(candidateId, assistantId, createdAt);
}

/** 快照中已不存在的候选只按会议范围裁剪；目标库独有的新会议不受影响。 */
export function pruneMissingCandidates(
  db: DatabaseInstance,
  meetingIds: ReadonlySet<string>,
  keptIds: ReadonlyMap<string, ReadonlySet<string>>,
  asOf: string,
): void {
  const rows = db.prepare(
    `SELECT id,created_at FROM meeting_memory_candidates
      WHERE meeting_id = ? AND created_at <= ? AND updated_at <= ?
        AND edit_version = 1 AND created_at = updated_at`,
  );
  const deleteRecipients = db.prepare(
    `DELETE FROM meeting_memory_candidate_grants WHERE candidate_id = ?`,
  );
  const deleteCandidate = db.prepare(`DELETE FROM meeting_memory_candidates WHERE id = ?`);
  for (const meetingId of meetingIds) {
    const keep = keptIds.get(meetingId) ?? new Set<string>();
    for (const row of rows.all(meetingId, asOf, asOf) as Array<{ id: string }>) {
      if (keep.has(row.id)) continue;
      deleteRecipients.run(row.id);
      deleteCandidate.run(row.id);
    }
  }
}

/** 来源自然键是 memory + meeting + sourceEventKey；返回受影响记忆供后续授权对账。 */
export function pruneMissingSources(
  db: DatabaseInstance,
  meetingIds: ReadonlySet<string>,
  keptKeys: ReadonlyMap<string, ReadonlySet<string>>,
  asOf: string,
): Set<string> {
  const rows = db.prepare(
    `SELECT id,memory_id,source_event_key FROM meeting_memory_sources
      WHERE meeting_id = ? AND created_at <= ?`,
  );
  const deleteSource = db.prepare(`DELETE FROM meeting_memory_sources WHERE id = ?`);
  const affectedMemoryIds = new Set<string>();
  for (const meetingId of meetingIds) {
    const keep = keptKeys.get(meetingId) ?? new Set<string>();
    for (const row of rows.all(meetingId, asOf) as Array<{
      id: string; memory_id: string; source_event_key: string;
    }>) {
      affectedMemoryIds.add(row.memory_id);
      if (!keep.has(`${row.memory_id}\0${row.source_event_key}`)) deleteSource.run(row.id);
    }
  }
  return affectedMemoryIds;
}

/** 既有记忆只减不增：撤销/移除会生效，但归档不能给目标库已有记忆扩大接收者。 */
export function retainMemoryGrants(
  db: DatabaseInstance,
  memoryId: string,
  allowedAssistantIds: ReadonlySet<string>,
  asOf: string,
): void {
  const current = db.prepare(
    `SELECT assistant_id FROM meeting_memory_grants
      WHERE memory_id = ? AND created_at <= ?`,
  ).all(memoryId, asOf) as Array<{ assistant_id: string }>;
  const remove = db.prepare(
    `DELETE FROM meeting_memory_grants WHERE memory_id = ? AND assistant_id = ?`,
  );
  for (const row of current) {
    if (!allowedAssistantIds.has(row.assistant_id)) remove.run(memoryId, row.assistant_id);
  }
}
