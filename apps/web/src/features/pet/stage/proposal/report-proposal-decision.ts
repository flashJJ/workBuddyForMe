'use client';

import type { LifeActionId } from '@wbfm/shared/pet-life';
import { withManagedHeaders } from '@/lib/api/client';
import type { PetProposalDecisionEvent } from './use-pet-proposal';

/**
 * v7.12：把征询结果上报到按角色隔离的决策日志并触发人生落账；失败静默，不阻断交互。
 * 使用 fetch keepalive：小剧场等动作会立即关闭桌宠窗，普通请求可能被中断而丢落账。
 */
export async function reportProposalDecision(
  selfKey: string | undefined,
  event: PetProposalDecisionEvent,
): Promise<void> {
  const { candidate, outcome } = event;
  const payload = JSON.stringify({
    ...(selfKey ? { selfKey } : {}),
    actionId: candidate.id as LifeActionId,
    outcome,
    ...(typeof candidate.lifeScore === 'number' ? { score: candidate.lifeScore } : {}),
    ...(candidate.lifeReasons && candidate.lifeReasons.length > 0
      ? { reasons: candidate.lifeReasons }
      : {}),
  });
  try {
    await fetch('/api/self/life/decisions', withManagedHeaders({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
      keepalive: true,
    }));
  } catch {
    // 决策日志/落账不可用时不打扰用户
  }
}
