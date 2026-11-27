import type { DatabaseInstance } from '../../../client';
import type {
  SelfDesire,
  SelfDesireKind,
  SelfDesireSource,
  SelfDesireStatus,
} from '@wbfm/shared/types';
import { SELF_DESIRE_MAX_OPEN } from '@wbfm/shared/constants';
import { nowIso } from '../../ops/mappers';
import { mapSelfDesire, type SelfDesireRow } from './self-mappers';

export interface SelfDesireAddFields {
  selfKey: string;
  kind: SelfDesireKind;
  content: string;
  intensity?: number;
  source?: SelfDesireSource;
  originMemoryId?: string | null;
  cooldownUntil?: string | null;
  expiresAt?: string | null;
}

export interface SelfDesireUpdateFields {
  content?: string;
  intensity?: number;
  status?: SelfDesireStatus;
  cooldownUntil?: string | null;
  expiresAt?: string | null;
}

/** v5.8 心愿仓储：open 上限裁剪、过期、为主动发起挑选一条。 */
export function createSelfDesireRepository(db: DatabaseInstance) {
  return {
    add(fields: SelfDesireAddFields): SelfDesire {
      const ts = nowIso();
      const result = db
        .prepare(
          `INSERT INTO avatar_self_desires
             (self_key, kind, content, intensity, status, source, origin_memory_id,
              cooldown_until, expires_at, last_acted_at, act_count, created_at, updated_at)
           VALUES
             (@selfKey, @kind, @content, @intensity, 'open', @source, @originMemoryId,
              @cooldownUntil, @expiresAt, NULL, 0, @ts, @ts)`,
        )
        .run({
          selfKey: fields.selfKey,
          kind: fields.kind,
          content: fields.content,
          intensity: fields.intensity ?? 0.5,
          source: fields.source ?? 'extract',
          originMemoryId:
            fields.originMemoryId === null || fields.originMemoryId === undefined
              ? null
              : Number(fields.originMemoryId),
          cooldownUntil: fields.cooldownUntil ?? null,
          expiresAt: fields.expiresAt ?? null,
          ts,
        });
      this.trimOpen(fields.selfKey);
      return this.findById(String(result.lastInsertRowid))!;
    },

    findById(id: string): SelfDesire | null {
      const row = db
        .prepare(`SELECT * FROM avatar_self_desires WHERE id = ?`)
        .get(Number(id)) as SelfDesireRow | undefined;
      return row ? mapSelfDesire(row) : null;
    },

    list(selfKey: string, options: { status?: SelfDesireStatus; limit?: number } = {}): SelfDesire[] {
      const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
      const payload: Record<string, unknown> = { selfKey, limit };
      const condition = options.status ? 'AND status = @status' : '';
      if (options.status) payload.status = options.status;
      const rows = db
        .prepare(
          `SELECT * FROM avatar_self_desires
            WHERE self_key = @selfKey ${condition}
            ORDER BY intensity DESC, created_at ASC
            LIMIT @limit`,
        )
        .all(payload) as SelfDesireRow[];
      return rows.map(mapSelfDesire);
    },

    update(id: string, fields: SelfDesireUpdateFields): SelfDesire | null {
      const columnMap: Record<keyof SelfDesireUpdateFields, string> = {
        content: 'content',
        intensity: 'intensity',
        status: 'status',
        cooldownUntil: 'cooldown_until',
        expiresAt: 'expires_at',
      };
      const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
      if (entries.length === 0) return this.findById(id);
      const assignments = entries.map(([key]) => `${columnMap[key as keyof SelfDesireUpdateFields]} = @${key}`);
      const payload: Record<string, unknown> = { id: Number(id), updatedAt: nowIso() };
      for (const [key, value] of entries) payload[key] = value;
      db.prepare(
        `UPDATE avatar_self_desires SET ${assignments.join(', ')}, updated_at = @updatedAt
           WHERE id = @id`,
      ).run(payload);
      return this.findById(id);
    },

    countOpen(selfKey: string): number {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS n FROM avatar_self_desires WHERE self_key = ? AND status = 'open'`,
        )
        .get(selfKey) as { n: number };
      return row.n;
    },

    /** open 超出上限时，按强度最低、创建最早自动过期 */
    trimOpen(selfKey: string, max = SELF_DESIRE_MAX_OPEN): number {
      const excess = this.countOpen(selfKey) - max;
      if (excess <= 0) return 0;
      return db
        .prepare(
          `UPDATE avatar_self_desires
              SET status = 'expired', updated_at = @ts
            WHERE id IN (
              SELECT id FROM avatar_self_desires
               WHERE self_key = @selfKey AND status = 'open'
               ORDER BY intensity ASC, created_at ASC
               LIMIT @excess
            )`,
        )
        .run({ selfKey, excess, ts: nowIso() }).changes;
    },

    expireOverdue(selfKey: string, now = nowIso()): number {
      return db
        .prepare(
          `UPDATE avatar_self_desires
              SET status = 'expired', updated_at = ?
            WHERE self_key = ? AND status = 'open'
              AND expires_at IS NOT NULL AND expires_at <= ?`,
        )
        .run(now, selfKey, now).changes;
    },

    /** 主动发起/自发表达的候选：强度最高、未冷却、未过期 */
    pickActionable(selfKey: string, now = nowIso()): SelfDesire | null {
      const row = db
        .prepare(
          `SELECT * FROM avatar_self_desires
            WHERE self_key = ? AND status = 'open'
              AND (cooldown_until IS NULL OR cooldown_until <= ?)
              AND (expires_at IS NULL OR expires_at > ?)
            ORDER BY intensity DESC, COALESCE(last_acted_at, created_at) ASC
            LIMIT 1`,
        )
        .get(selfKey, now, now) as SelfDesireRow | undefined;
      return row ? mapSelfDesire(row) : null;
    },

    recordAct(id: string, at = nowIso()): SelfDesire | null {
      db.prepare(
        `UPDATE avatar_self_desires
            SET act_count = act_count + 1, last_acted_at = ?, updated_at = ?
          WHERE id = ?`,
      ).run(at, at, Number(id));
      return this.findById(id);
    },

    /** 重置：过期该形象的全部待办心愿 */
    expireAll(selfKey: string): number {
      return db
        .prepare(
          `UPDATE avatar_self_desires
              SET status = 'expired', updated_at = ?
            WHERE self_key = ? AND status IN ('open', 'pursuing')`,
        )
        .run(nowIso(), selfKey).changes;
    },
  };
}
