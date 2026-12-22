/** 定时任务仓储 SQL 与时间计算辅助（批次 18 从 scheduled-task-repo.ts 外提，守 260 行预警） */

type ScheduledTaskSpec = {
  kind: 'once' | 'daily' | 'weekly';
  hour: number;
  minute: number;
  weekday?: number | null;
  atDate?: string | null;
  timezone: string;
};

export function computeNextRunIso(
  computeNextRunMs: (spec: ScheduledTaskSpec, fromMs: number) => number | null,
  clock: () => number,
  input: ScheduledTaskSpec,
): string {
  const ms = computeNextRunMs(input, clock());
  if (ms === null) {
    throw Object.assign(new Error('提醒时间已过期'), { code: 'SCHEDULE_EXPIRED' });
  }
  return new Date(ms).toISOString();
}

export function encodeScheduledPayload(value: unknown): string | null {
  return value ? (JSON.stringify(value) ?? null) : null;
}

export const INSERT_SCHEDULED_TASK_SQL = `INSERT INTO scheduled_tasks(
           id, assistant_id, kind, hour, minute, weekday, at_date, timezone, text,
           enabled, next_run_at, last_fired_at, payload_json, created_at, updated_at)
         VALUES (
           @id, @assistantId, @kind, @hour, @minute, @weekday, @atDate, @timezone, @text,
           1, @nextRunAt, NULL, @payloadJson, @ts, @ts)`;

export const LIST_SCHEDULED_TASKS_BY_ASSISTANT_SQL = `SELECT * FROM scheduled_tasks WHERE assistant_id = ?
                 ORDER BY next_run_at ASC, id ASC`;

export const LIST_SCHEDULED_TASKS_SQL = `SELECT * FROM scheduled_tasks ORDER BY next_run_at ASC, id ASC`;

export const LIST_DUE_SCHEDULED_TASKS_SQL = `SELECT * FROM scheduled_tasks
            WHERE enabled = 1 AND next_run_at <= ?
            ORDER BY next_run_at ASC, id ASC`;

export const UPDATE_SCHEDULED_TASK_SQL = `UPDATE scheduled_tasks
            SET hour=@hour, minute=@minute, weekday=@weekday, at_date=@atDate, text=@text,
                enabled=@enabled, next_run_at=@nextRunAt, payload_json=@payloadJson,
                updated_at=@updatedAt
          WHERE id=@id`;

export const MARK_FIRED_ONCE_SQL = `UPDATE scheduled_tasks
              SET enabled=0, last_fired_at=@firedAt, updated_at=@updatedAt WHERE id=@id`;

export const MARK_FIRED_RECURRING_SQL = `UPDATE scheduled_tasks
              SET last_fired_at=@firedAt,
                  next_run_at=COALESCE(@nextRunAt, next_run_at),
                  updated_at=@updatedAt
            WHERE id=@id`;

export const RESTORE_SCHEDULED_TASK_SQL = `INSERT OR IGNORE INTO scheduled_tasks(
             id, assistant_id, kind, hour, minute, weekday, at_date, timezone, text,
             enabled, next_run_at, last_fired_at, payload_json, created_at, updated_at)
           VALUES (
             @id, @assistantId, @kind, @hour, @minute, @weekday, @atDate, @timezone, @text,
             @enabled, @nextRunAt, @lastFiredAt, @payloadJson, @createdAt, @updatedAt)`;
