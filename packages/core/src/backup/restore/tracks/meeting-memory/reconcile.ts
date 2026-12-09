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
  const epoch = '1970-01-01T00:00:00.000Z';
  if (!reconcile) {
    return db.prepare(
      `INSERT OR IGNORE INTO meeting_memory_settings
         (meeting_id,read_enabled,capture_enabled,story_recall_enabled,updated_at) VALUES (?,?,?,?,?)`,
    ).run(d.meetingId, d.readEnabled ? 1 : 0, d.captureEnabled ? 1 : 0,
      d.storyRecallEnabled ? 1 : 0, d.updatedAt ?? epoch)
      .changes > 0;
  }
  return db.prepare(
    `INSERT INTO meeting_memory_settings(meeting_id,read_enabled,capture_enabled,story_recall_enabled,updated_at)
     VALUES (?,?,?,?,?) ON CONFLICT(meeting_id) DO UPDATE SET
       read_enabled=excluded.read_enabled, capture_enabled=excluded.capture_enabled,
       story_recall_enabled=excluded.story_recall_enabled,
       updated_at=excluded.updated_at
     WHERE excluded.updated_at >= meeting_memory_settings.updated_at`,
  ).run(d.meetingId, d.readEnabled ? 1 : 0, d.captureEnabled ? 1 : 0,
    d.storyRecallEnabled ? 1 : 0, d.updatedAt ?? epoch)
    .changes > 0;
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

/**
 * 只撤回本恢复链曾从归档导入的授权。
 * 目标库恢复前已有、或恢复后本地新增的授权不在这个集合中，绝不由源端快照删除。
 */
export function retainImportedGrants(
  db: DatabaseInstance,
  memoryId: string,
  allowedAssistantIds: ReadonlySet<string>,
  imported: ReadonlyMap<string, string>,
): void {
  const remove = db.prepare(
    `DELETE FROM meeting_memory_grants
      WHERE memory_id = ? AND assistant_id = ? AND created_at = ?`,
  );
  for (const [assistantId, createdAt] of imported) {
    if (!allowedAssistantIds.has(assistantId)) remove.run(memoryId, assistantId, createdAt);
  }
}
