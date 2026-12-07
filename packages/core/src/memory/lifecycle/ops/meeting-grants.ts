import { ApiError } from '@wbfm/shared/errors';
import { nowIso, type DatabaseInstance } from '@wbfm/database';

/** meeting 作用域必须有非空接收者；授权与记忆写入处于同一事务。 */
export function syncMeetingGrants(
  db: DatabaseInstance,
  memoryId: string,
  recipientIds: string[] | undefined,
): void {
  if (!recipientIds || recipientIds.length === 0) {
    throw new ApiError('VALIDATION_ERROR', '会议共享记忆必须指定接收者');
  }
  db.prepare(`DELETE FROM meeting_memory_grants WHERE memory_id = ?`).run(memoryId);
  const insert = db.prepare(
    `INSERT OR IGNORE INTO meeting_memory_grants(memory_id,assistant_id,created_at)
     VALUES (?,?,?)`,
  );
  for (const assistantId of [...new Set(recipientIds)]) {
    insert.run(memoryId, assistantId, nowIso());
  }
}
