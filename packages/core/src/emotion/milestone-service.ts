/**
 * v2.0 M2 共同里程碑服务：
 * - 评估只依据只读统计（emotion_events 最早正向互动 + agent_runs done 计数），
 *   不新埋执行链路；达成事实幂等落 relationship_milestones（唯一索引兜底）；
 * - 触发时机：①每日检查点形象扫描（进程内按本地日去重，随 scheduler 心跳）；
 *   ②聊天页 GET 里程碑时懒评估（协作次数当天变化能实时达成）；
 * - relationshipEnabled=false 时冻结评估（已达成记录仍可查询，面板在 UI 层隐藏）。
 *
 * v5.13：里程碑归属形象（selfKey），助手只是来源；协作数跨全部助手累计。
 */
import { createRelationshipMilestoneRepository } from '@wbfm/database';
import {
  localDayKey,
  type RelationshipMilestoneRecord,
} from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../services/base/deps';
import { createSettingsService } from '../services/settings/settings-service';
import { resolveSelfKey } from '../self/self-key';
import { evaluateMilestones, type MilestoneStats } from './milestone';

export interface MilestoneService {
  /** 列出当前形象全部达成记录（正序）；不触发评估 */
  list(): RelationshipMilestoneRecord[];
  /** 懒评估当前形象并返回【本次新达成】记录（聊天页轮询/纪念演出判定用） */
  evaluate(now?: number): RelationshipMilestoneRecord[];
  /** 每日检查点：评估当前形象（进程内按本地日去重）；返回新达成记录 */
  evaluateAll(now?: number): RelationshipMilestoneRecord[];
}

function statsOf(
  repo: ReturnType<typeof createRelationshipMilestoneRepository>,
  selfKey: string,
): MilestoneStats {
  const raw = repo.statsFor(selfKey);
  return {
    firstPositiveDayKey: raw.firstPositiveEventAt
      ? localDayKey(new Date(raw.firstPositiveEventAt).getTime())
      : null,
    collabDoneCount: raw.collabDoneCount,
  };
}

export function createMilestoneService(deps: ServiceDeps): MilestoneService {
  const settings = createSettingsService(deps);
  const repo = createRelationshipMilestoneRepository(deps.db);
  /** 每日扫描的进程内日守卫（重启后重跑由唯一索引幂等兜底） */
  let scannedDay: string | null = null;

  const evaluateInternal = (now: number): RelationshipMilestoneRecord[] => {
    const selfKey = resolveSelfKey(deps);
    const existing = repo.findBySelf(selfKey);
    const achieved = new Set(existing.map((m) => m.milestoneKey));
    const due = evaluateMilestones(statsOf(repo, selfKey), localDayKey(now), achieved);
    const achievedAt = new Date(now).toISOString();
    const created: RelationshipMilestoneRecord[] = [];
    for (const def of due) {
      const record = repo.achieve({
        selfKey,
        assistantId: null,
        milestoneKey: def.key,
        achievedAt,
        payload: { sceneId: def.sceneId },
      });
      if (record) created.push(record);
    }
    return created;
  };

  return {
    list() {
      return repo.findBySelf(resolveSelfKey(deps));
    },

    evaluate(now = Date.now()) {
      if (settings.get().relationshipEnabled === false) return [];
      try {
        return evaluateInternal(now);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.warn(
          `[wbfm] 里程碑评估失败（形象 ${resolveSelfKey(deps)}）：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return [];
      }
    },

    evaluateAll(now = Date.now()) {
      if (settings.get().relationshipEnabled === false) return [];
      const dayKey = localDayKey(now);
      if (scannedDay === dayKey) return [];
      scannedDay = dayKey;
      try {
        return evaluateInternal(now);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.warn(
          `[wbfm] 里程碑每日评估失败（形象 ${resolveSelfKey(deps)}）：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return [];
      }
    },
  };
}
