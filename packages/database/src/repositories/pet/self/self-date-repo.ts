import type { DatabaseInstance } from '../../../client';
import type { SelfDate, SelfDateKind } from '@wbfm/shared/types';
import { nowIso } from '../../ops/mappers';
import { mapSelfDate, type SelfDateRow } from './self-mappers';

export interface SelfDateAddFields {
  selfKey: string;
  kind: SelfDateKind;
  title: string;
  month: number;
  day: number;
  year?: number | null;
  leadDays?: number;
  enabled?: boolean;
}

export interface SelfDateUpdateFields {
  kind?: SelfDateKind;
  title?: string;
  month?: number;
  day?: number;
  year?: number | null;
  leadDays?: number;
  enabled?: boolean;
}

const LIST_MAX = 50;

/** v5.10 纪念日仓储：公历月日 + 可选起始年；同 selfKey 内按标题/月日可查重。 */
export function createSelfDateRepository(db: DatabaseInstance) {
  return {
    list(selfKey: string, limit = LIST_MAX): SelfDate[] {
      const rows = db
        .prepare(
          `SELECT * FROM avatar_self_dates
            WHERE self_key = ?
            ORDER BY month ASC, day ASC, id ASC
            LIMIT ?`,
        )
        .all(selfKey, Math.min(Math.max(limit, 1), 200)) as SelfDateRow[];
      return rows.map(mapSelfDate);
    },

    findById(id: string): SelfDate | null {
      const row = db
        .prepare(`SELECT * FROM avatar_self_dates WHERE id = ?`)
        .get(Number(id)) as SelfDateRow | undefined;
      return row ? mapSelfDate(row) : null;
    },

    add(fields: SelfDateAddFields): SelfDate {
      const ts = nowIso();
      const result = db
        .prepare(
          `INSERT INTO avatar_self_dates
             (self_key, kind, title, month, day, year, lead_days, enabled,
              last_announced_on, created_at, updated_at)
           VALUES
             (@selfKey, @kind, @title, @month, @day, @year, @leadDays, @enabled,
              NULL, @ts, @ts)`,
        )
        .run({
          selfKey: fields.selfKey,
          kind: fields.kind,
          title: fields.title,
          month: fields.month,
          day: fields.day,
          year: fields.year ?? null,
          leadDays: fields.leadDays ?? 1,
          enabled: fields.enabled === false ? 0 : 1,
          ts,
        });
      return this.findById(String(result.lastInsertRowid))!;
    },

    update(id: string, fields: SelfDateUpdateFields): SelfDate | null {
      const sets: string[] = [];
      const payload: Record<string, unknown> = { id: Number(id), ts: nowIso() };
      if (fields.kind !== undefined) {
        sets.push('kind = @kind');
        payload.kind = fields.kind;
      }
      if (fields.title !== undefined) {
        sets.push('title = @title');
        payload.title = fields.title;
      }
      if (fields.month !== undefined) {
        sets.push('month = @month');
        payload.month = fields.month;
      }
      if (fields.day !== undefined) {
        sets.push('day = @day');
        payload.day = fields.day;
      }
      if (fields.year !== undefined) {
        sets.push('year = @year');
        payload.year = fields.year;
      }
      if (fields.leadDays !== undefined) {
        sets.push('lead_days = @leadDays');
        payload.leadDays = fields.leadDays;
      }
      if (fields.enabled !== undefined) {
        sets.push('enabled = @enabled');
        payload.enabled = fields.enabled ? 1 : 0;
      }
      if (sets.length === 0) return this.findById(id);
      sets.push('updated_at = @ts');
      const result = db
        .prepare(`UPDATE avatar_self_dates SET ${sets.join(', ')} WHERE id = @id`)
        .run(payload);
      return result.changes > 0 ? this.findById(id) : null;
    },

    remove(id: string): boolean {
      return db.prepare(`DELETE FROM avatar_self_dates WHERE id = ?`).run(Number(id)).changes > 0;
    },

    count(selfKey: string): number {
      const row = db
        .prepare(`SELECT COUNT(*) AS n FROM avatar_self_dates WHERE self_key = ?`)
        .get(selfKey) as { n: number };
      return row.n;
    },

    findByTitleMonthDay(
      selfKey: string,
      title: string,
      month: number,
      day: number,
    ): SelfDate | null {
      const row = db
        .prepare(
          `SELECT * FROM avatar_self_dates
            WHERE self_key = ? AND title = ? AND month = ? AND day = ?
            ORDER BY id ASC LIMIT 1`,
        )
        .get(selfKey, title, month, day) as SelfDateRow | undefined;
      return row ? mapSelfDate(row) : null;
    },

    markAnnounced(id: string, on: string): void {
      db.prepare(
        `UPDATE avatar_self_dates SET last_announced_on = ?, updated_at = ? WHERE id = ?`,
      ).run(on, nowIso(), Number(id));
    },
  };
}

export type SelfDateRepository = ReturnType<typeof createSelfDateRepository>;
