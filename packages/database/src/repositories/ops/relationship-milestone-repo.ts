import type { DatabaseInstance } from '../../client';
import {
  relationshipMilestoneRecordSchema,
  type RelationshipMilestoneRecord,
} from '@wbfm/shared/schemas';

/** 共同里程碑表行 */
export interface RelationshipMilestoneRow {
  id: string;
  self_key: string;
  assistant_id: string | null;
  milestone_key: string;
  achieved_at: string;
  payload_json: string;
}

/** 里程碑统计输入（只读聚合，不新埋执行链路；见 05 §2.1） */
export interface RelationshipMilestoneStats {
  /** 最早一条正向互动（praise/chat/comfort）的 ISO 时间；从未互动为 null */
  firstPositiveEventAt: string | null;
  /** 全部助手 done 的协作运行累计数（关系属于形象，跨助手累计） */
  collabDoneCount: number;
}

export interface AchieveMilestoneInput {
  selfKey: string;
  /** 达成来源助手；关系检查点等全局达成为空 */
  assistantId?: string | null;
  milestoneKey: string;
  achievedAt: string;
  payload?: Record<string, unknown>;
}

function mapRow(row: RelationshipMilestoneRow): RelationshipMilestoneRecord | null {
  let payload: unknown = {};
  try {
    payload = JSON.parse(row.payload_json || '{}');
  } catch {
    payload = {};
  }
  const result = relationshipMilestoneRecordSchema.safeParse({
    id: row.id,
    selfKey: row.self_key,
    assistantId: row.assistant_id,
    milestoneKey: row.milestone_key,
    achievedAt: row.achieved_at,
    payload,
  });
  return result.success ? result.data : null;
}

/**
 * v5.13 共同里程碑仓储：归属形象（selfKey），助手只是达成来源。
 * - 达成记录以 (self_key, milestone_key) 唯一索引幂等；
 * - 统计只读 emotion_events / agent_runs，不依赖新埋点。
 */
export function createRelationshipMilestoneRepository(db: DatabaseInstance) {
  return {
    /** 幂等写入达成事实；已存在（含备份恢复的旧行）返回 null，不覆盖时间 */
    achieve(input: AchieveMilestoneInput): RelationshipMilestoneRecord | null {
      const id = `milestone:${input.selfKey}:${input.milestoneKey}`;
      const result = db
        .prepare(
          `INSERT OR IGNORE INTO relationship_milestones
             (id, self_key, assistant_id, milestone_key, achieved_at, payload_json)
           VALUES (@id, @selfKey, @assistantId, @milestoneKey, @achievedAt, @payloadJson)`,
        )
        .run({
          id,
          selfKey: input.selfKey,
          assistantId: input.assistantId ?? null,
          milestoneKey: input.milestoneKey,
          achievedAt: input.achievedAt,
          payloadJson: JSON.stringify(input.payload ?? {}),
        });
      if (result.changes === 0) return null;
      return this.findBySelf(input.selfKey).find(
        (m) => m.milestoneKey === input.milestoneKey,
      ) ?? null;
    },

    findBySelf(selfKey: string): RelationshipMilestoneRecord[] {
      const rows = db
        .prepare(
          `SELECT id, self_key, assistant_id, milestone_key, achieved_at, payload_json
             FROM relationship_milestones WHERE self_key = ?
             ORDER BY achieved_at ASC, milestone_key ASC`,
        )
        .all(selfKey) as RelationshipMilestoneRow[];
      return rows.map(mapRow).filter((m): m is RelationshipMilestoneRecord => m !== null);
    },

    listAll(): RelationshipMilestoneRecord[] {
      const rows = db
        .prepare(
          `SELECT id, self_key, assistant_id, milestone_key, achieved_at, payload_json
             FROM relationship_milestones ORDER BY achieved_at ASC`,
        )
        .all() as RelationshipMilestoneRow[];
      return rows.map(mapRow).filter((m): m is RelationshipMilestoneRecord => m !== null);
    },

    deleteBySelf(selfKey: string): number {
      return db
        .prepare(`DELETE FROM relationship_milestones WHERE self_key = ?`)
        .run(selfKey).changes;
    },

    /** 统计：最早正向互动时间（level_* 系统事件不计入）；协作数跨全部助手 */
    statsFor(selfKey: string): RelationshipMilestoneStats {
      const first = db
        .prepare(
          `SELECT MIN(created_at) AS at FROM emotion_events
             WHERE self_key = ? AND type IN ('praise', 'chat', 'comfort')`,
        )
        .get(selfKey) as { at: string | null } | undefined;
      const collab = db
        .prepare(`SELECT COUNT(*) AS n FROM agent_runs WHERE status = 'done'`)
        .get() as { n: number } | undefined;
      return {
        firstPositiveEventAt: first?.at ?? null,
        collabDoneCount: collab?.n ?? 0,
      };
    },
  };
}

export type RelationshipMilestoneRepository = ReturnType<
  typeof createRelationshipMilestoneRepository
>;
