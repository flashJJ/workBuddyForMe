import type { DatabaseInstance } from '../../../client';
import type { SelfProfile, SelfProfileStatus } from '@wbfm/shared/types';
import { nowIso } from '../../ops/mappers';
import { mapSelfProfile, type SelfProfileRow } from './self-mappers';

export interface SelfProfileSeed {
  selfKey: string;
  displayName: string;
  selfReference?: string | null;
  origin?: string | null;
}

export interface SelfProfileUpdateFields {
  displayName?: string;
  selfReference?: string | null;
  origin?: string | null;
  traits?: string[];
  likes?: string[];
  dislikes?: string[];
  boundaries?: string[];
  status?: SelfProfileStatus;
}

/** v5.8 自我档案仓储：一个 selfKey（avatarModelId）一份档案。 */
export function createSelfProfileRepository(db: DatabaseInstance) {
  return {
    /** 幂等建档：已存在时直接返回；不覆盖用户已编辑内容 */
    ensure(seed: SelfProfileSeed): SelfProfile {
      const ts = nowIso();
      db.prepare(
        `INSERT OR IGNORE INTO avatar_selves
           (self_key, display_name, self_reference, origin, narrative, narrative_version,
            traits_json, likes_json, dislikes_json, boundaries_json, status, created_at, updated_at)
         VALUES (@selfKey, @displayName, @selfReference, @origin, '', 1,
            '[]', '[]', '[]', '[]', 'active', @ts, @ts)`,
      ).run({
        selfKey: seed.selfKey,
        displayName: seed.displayName,
        selfReference: seed.selfReference ?? '我',
        origin: seed.origin ?? null,
        ts,
      });
      return this.find(seed.selfKey)!;
    },

    find(selfKey: string): SelfProfile | null {
      const row = db
        .prepare(`SELECT * FROM avatar_selves WHERE self_key = ?`)
        .get(selfKey) as SelfProfileRow | undefined;
      return row ? mapSelfProfile(row) : null;
    },

    list(): SelfProfile[] {
      const rows = db
        .prepare(`SELECT * FROM avatar_selves ORDER BY updated_at DESC`)
        .all() as SelfProfileRow[];
      return rows.map(mapSelfProfile);
    },

    update(selfKey: string, fields: SelfProfileUpdateFields): SelfProfile | null {
      const columnMap: Record<keyof SelfProfileUpdateFields, string> = {
        displayName: 'display_name',
        selfReference: 'self_reference',
        origin: 'origin',
        traits: 'traits_json',
        likes: 'likes_json',
        dislikes: 'dislikes_json',
        boundaries: 'boundaries_json',
        status: 'status',
      };
      const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
      if (entries.length === 0) return this.find(selfKey);
      const assignments = entries.map(([key]) => `${columnMap[key as keyof SelfProfileUpdateFields]} = @${key}`);
      const payload: Record<string, unknown> = { selfKey, updatedAt: nowIso() };
      for (const [key, value] of entries) {
        const column = key as keyof SelfProfileUpdateFields;
        payload[column] = Array.isArray(value) ? JSON.stringify(value) : value;
      }
      db.prepare(
        `UPDATE avatar_selves SET ${assignments.join(', ')}, updated_at = @updatedAt
           WHERE self_key = @selfKey`,
      ).run(payload);
      return this.find(selfKey);
    },

    /** 反思应用：只改叙事与版本号，不动用户编辑的档案字段 */
    setNarrative(selfKey: string, narrative: string, version: number): SelfProfile | null {
      db.prepare(
        `UPDATE avatar_selves
            SET narrative = @narrative, narrative_version = @version, updated_at = @ts
          WHERE self_key = @selfKey`,
      ).run({ selfKey, narrative, version, ts: nowIso() });
      return this.find(selfKey);
    },

    setOriginStory(selfKey: string, origin: string, at: string): SelfProfile | null {
      db.prepare(
        `UPDATE avatar_selves
            SET origin = @origin, origin_story_at = @at, updated_at = @at
          WHERE self_key = @selfKey`,
      ).run({ selfKey, origin, at });
      return this.find(selfKey);
    },

    markReflected(selfKey: string, at: string): void {
      db.prepare(`UPDATE avatar_selves SET last_reflected_at = ?, updated_at = ? WHERE self_key = ?`).run(
        at,
        at,
        selfKey,
      );
    },

    /** 重置：叙事归零、来历清空，保留档案行与审计 */
    reset(selfKey: string): SelfProfile | null {
      const ts = nowIso();
      db.prepare(
        `UPDATE avatar_selves
            SET narrative = '', narrative_version = 1, origin = NULL, origin_story_at = NULL,
                last_reflected_at = NULL, status = 'active', updated_at = ?
          WHERE self_key = ?`,
      ).run(ts, selfKey);
      return this.find(selfKey);
    },
  };
}
