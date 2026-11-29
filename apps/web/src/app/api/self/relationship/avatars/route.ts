import {
  createEmotionStateRepository,
  createRelationshipMilestoneRepository,
} from '@wbfm/database';
import { resolveSelfKey } from '@wbfm/core';
import { displayLevelOf } from '@wbfm/core/relationship-client';
import { createDefaultEmotionState } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

export interface SelfRelationshipAvatarView {
  selfKey: string;
  /** 当前形象 */
  current: boolean;
  level: number;
  highestLevelEver: number;
  intimacy: number;
  trust: number;
  milestones: number;
  /** 最近一次情绪状态更新时间（ISO；无状态为 null） */
  updatedAt: string | null;
  /** 用户导入 VRM 的展示名；内置 Live2D/VRM 由前端 i18n 解析 */
  userAvatarName: string | null;
}

/**
 * v5.16：列出各形象的关系概览（只读）。
 * 情绪/关系按 selfKey 归属；这里一次返回全部形象，便于恢复后确认数据落在哪个形象。
 */
export const GET = defineRoute(({ services }) => {
  const db = services.db;
  const currentSelfKey = resolveSelfKey(services);
  const states = createEmotionStateRepository(db).list();
  const milestoneCounts = new Map<string, number>();
  for (const milestone of createRelationshipMilestoneRepository(db).listAll()) {
    milestoneCounts.set(
      milestone.selfKey,
      (milestoneCounts.get(milestone.selfKey) ?? 0) + 1,
    );
  }
  const userNames = new Map(
    services.vrmAvatars.list().map((avatar) => [avatar.fileRef, avatar.name]),
  );

  const known = new Set(states.map((state) => state.selfKey));
  const rows: SelfRelationshipAvatarView[] = states.map((state) => ({
    selfKey: state.selfKey,
    current: state.selfKey === currentSelfKey,
    level: displayLevelOf(state.state.relationship, state.state.relation),
    highestLevelEver: state.state.relationship.highestLevelEver,
    intimacy: state.state.relation.intimacy,
    trust: state.state.relation.trust,
    milestones: milestoneCounts.get(state.selfKey) ?? 0,
    updatedAt: state.updatedAt,
    userAvatarName: userNames.get(state.selfKey.replace(/^vrm:/, '')) ?? null,
  }));

  // 当前形象还没有状态行时也给一行默认值，避免面板空白
  if (!known.has(currentSelfKey)) {
    const fallback = createDefaultEmotionState(Date.now());
    rows.push({
      selfKey: currentSelfKey,
      current: true,
      level: displayLevelOf(fallback.relationship, fallback.relation),
      highestLevelEver: fallback.relationship.highestLevelEver,
      intimacy: fallback.relation.intimacy,
      trust: fallback.relation.trust,
      milestones: milestoneCounts.get(currentSelfKey) ?? 0,
      updatedAt: null,
      userAvatarName: userNames.get(currentSelfKey.replace(/^vrm:/, '')) ?? null,
    });
  }

  rows.sort((left, right) => {
    if (left.current !== right.current) return left.current ? -1 : 1;
    return (right.updatedAt ?? '').localeCompare(left.updatedAt ?? '');
  });
  return jsonOk({ currentSelfKey, avatars: rows });
});
