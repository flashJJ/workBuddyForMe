import type { DatabaseInstance } from '../../../client';
import type {
  SelfStrategy,
  SelfStrategyDomain,
  SelfStrategyStatus,
} from '@wbfm/shared/types';
import { nowIso } from '../../ops/mappers';
import { mapSelfStrategy, type SelfStrategyRow } from './self-mappers';

export interface SelfStrategyUpsertFields {
  selfKey: string;
  domain: SelfStrategyDomain;
  key: string;
  statement: string;
  confidence?: number;
}

export interface SelfStrategyUpdateFields {
  statement?: string;
  confidence?: number;
  trials?: number;
  successes?: number;
  status?: SelfStrategyStatus;
  lastUsedAt?: string | null;
  lastOutcomeAt?: string | null;
  locked?: boolean;
  editedAt?: string | null;
}

/** v5.8 自学习策略仓储：置信度更新由 core 纯函数计算，这里只负责落库。 */
export function createSelfStrategyRepository(db: DatabaseInstance) {
  return {
    upsert(fields: SelfStrategyUpsertFields): SelfStrategy {
      const ts = nowIso();
      db.prepare(
        `INSERT INTO avatar_self_strategies
           (self_key, domain, key, statement, confidence, trials, successes, status,
            last_used_at, last_outcome_at, locked, edited_at, created_at, updated_at)
         VALUES (@selfKey, @domain, @key, @statement, @confidence, 0, 0, 'active',
            NULL, NULL, 0, NULL, @ts, @ts)
         ON CONFLICT(self_key, domain, key) DO UPDATE SET
           -- v5.9：用户编辑（locked=1）后不再覆盖文案，置信度仍可更新
           statement = CASE
             WHEN avatar_self_strategies.locked = 1 THEN avatar_self_strategies.statement
             ELSE excluded.statement
           END,
           updated_at = excluded.updated_at`,
      ).run({
        selfKey: fields.selfKey,
        domain: fields.domain,
        key: fields.key,
        statement: fields.statement,
        confidence: fields.confidence ?? 0.5,
        ts,
      });
      return this.findByKey(fields.selfKey, fields.domain, fields.key)!;
    },

    findById(id: string): SelfStrategy | null {
      const row = db
        .prepare(`SELECT * FROM avatar_self_strategies WHERE id = ?`)
        .get(Number(id)) as SelfStrategyRow | undefined;
      return row ? mapSelfStrategy(row) : null;
    },

    findByKey(selfKey: string, domain: SelfStrategyDomain, key: string): SelfStrategy | null {
      const row = db
        .prepare(
          `SELECT * FROM avatar_self_strategies
            WHERE self_key = ? AND domain = ? AND key = ?`,
        )
        .get(selfKey, domain, key) as SelfStrategyRow | undefined;
      return row ? mapSelfStrategy(row) : null;
    },

    list(selfKey: string, options: { status?: SelfStrategyStatus; limit?: number } = {}): SelfStrategy[] {
      const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
      const condition = options.status ? 'AND status = @status' : '';
      const payload: Record<string, unknown> = { selfKey, limit };
      if (options.status) payload.status = options.status;
      const rows = db
        .prepare(
          `SELECT * FROM avatar_self_strategies
            WHERE self_key = @selfKey ${condition}
            ORDER BY confidence DESC, updated_at DESC
            LIMIT @limit`,
        )
        .all(payload) as SelfStrategyRow[];
      return rows.map(mapSelfStrategy);
    },

    update(id: string, fields: SelfStrategyUpdateFields): SelfStrategy | null {
      const columnMap: Record<keyof SelfStrategyUpdateFields, string> = {
        statement: 'statement',
        confidence: 'confidence',
        trials: 'trials',
        successes: 'successes',
        status: 'status',
        lastUsedAt: 'last_used_at',
        lastOutcomeAt: 'last_outcome_at',
        locked: 'locked',
        editedAt: 'edited_at',
      };
      const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
      if (entries.length === 0) return this.findById(id);
      const assignments = entries.map(([key]) => `${columnMap[key as keyof SelfStrategyUpdateFields]} = @${key}`);
      const payload: Record<string, unknown> = { id: Number(id), updatedAt: nowIso() };
      for (const [key, value] of entries) {
        payload[key] = key === 'locked' ? (value ? 1 : 0) : value;
      }
      db.prepare(
        `UPDATE avatar_self_strategies SET ${assignments.join(', ')}, updated_at = @updatedAt
           WHERE id = @id`,
      ).run(payload);
      return this.findById(id);
    },

    countActive(selfKey: string): number {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS n FROM avatar_self_strategies WHERE self_key = ? AND status = 'active'`,
        )
        .get(selfKey) as { n: number };
      return row.n;
    },

    /** 上限兜底：active 超出时退役置信度最低、最久未用的一条 */
    retireWeakest(selfKey: string): SelfStrategy | null {
      const row = db
        .prepare(
          `SELECT * FROM avatar_self_strategies
            WHERE self_key = ? AND status = 'active'
            ORDER BY confidence ASC, COALESCE(last_used_at, created_at) ASC
            LIMIT 1`,
        )
        .get(selfKey) as SelfStrategyRow | undefined;
      if (!row) return null;
      this.update(String(row.id), { status: 'retired' });
      return this.findById(String(row.id));
    },

    /** 重置：退役该形象的全部策略 */
    retireAll(selfKey: string): number {
      return db
        .prepare(
          `UPDATE avatar_self_strategies
              SET status = 'retired', updated_at = ?
            WHERE self_key = ? AND status = 'active'`,
        )
        .run(nowIso(), selfKey).changes;
    },
  };
}
