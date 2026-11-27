import { createSelfRepository } from '@wbfm/database';
import type { SelfDesireStatus, SelfReflection } from '@wbfm/shared/types';
import { SELF_DESIRE_TTL_DAYS, SELF_STRATEGY_MAX_ACTIVE } from '@wbfm/shared/constants';
import type { ServiceDeps } from '../../services/base/deps';
import { recordSelfEvent } from '../self-audit';
import { setSelfNarrative } from '../self-profile';
import type { ReflectionOutput } from './self-reflect-prompt';

/** v5.8 反思落库与叙事版本操作（从 self-reflect.ts 拆出）。 */

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ApplyReflectionParams {
  selfKey: string;
  output: ReflectionOutput;
  watermarkMemoryId: number | null;
  memoryCount: number;
  now?: Date;
}

export interface AppliedReflection {
  reflection: SelfReflection;
  applied: boolean;
}

export function applyReflection(
  deps: ServiceDeps,
  params: ApplyReflectionParams,
): AppliedReflection | null {
  const repo = createSelfRepository(deps.db);
  const now = params.now ?? new Date();
  const profile = repo.profile.find(params.selfKey);
  if (!profile) return null;
  const status = params.output.requiresReview ? 'pending' : 'applied';
  const version = profile.narrativeVersion + 1;
  const reflection = repo.reflections.add({
    selfKey: params.selfKey,
    kind: 'daily',
    summary: params.output.summary,
    narrativeBefore: profile.narrative,
    narrativeAfter: params.output.narrative,
    narrativeVersion: version,
    status,
    memoryCount: params.memoryCount,
    watermarkMemoryId:
      params.watermarkMemoryId === null ? null : String(params.watermarkMemoryId),
  });
  repo.profile.markReflected(params.selfKey, now.toISOString());

  if (status === 'applied') {
    setSelfNarrative(deps, params.selfKey, params.output.narrative, version);
    applyReflectionSideEffects(deps, params.selfKey, params.output, now);
  }
  recordSelfEvent(deps, {
    selfKey: params.selfKey,
    actor: 'self',
    action: 'reflect.run',
    targetKind: 'reflection',
    targetId: reflection.id,
    summary: status === 'pending' ? `第 ${version} 版叙事待确认` : `第 ${version} 版叙事已生效`,
  });
  return { reflection, applied: status === 'applied' };
}

function applyReflectionSideEffects(
  deps: ServiceDeps,
  selfKey: string,
  output: ReflectionOutput,
  now: Date,
): void {
  const repo = createSelfRepository(deps.db);
  const expiresAt = new Date(now.getTime() + SELF_DESIRE_TTL_DAYS * DAY_MS).toISOString();
  for (const desire of output.desires) {
    repo.desires.add({
      selfKey,
      kind: desire.kind,
      content: desire.content,
      intensity: desire.intensity,
      source: 'reflect',
      expiresAt,
    });
  }
  for (const update of output.desireUpdates) {
    const desire = repo.desires.findById(update.id);
    if (!desire || desire.selfKey !== selfKey) continue;
    repo.desires.update(desire.id, { status: update.status as SelfDesireStatus });
  }
  for (const hint of output.strategyHints) {
    const existed = repo.strategies.findByKey(selfKey, hint.domain, hint.key);
    repo.strategies.upsert({
      selfKey,
      domain: hint.domain,
      key: hint.key,
      statement: hint.statement,
      confidence: 0.5,
    });
    if (!existed) {
      recordSelfEvent(deps, {
        selfKey,
        actor: 'self',
        action: 'strategy.create',
        targetKind: 'strategy',
        summary: hint.statement,
      });
    }
  }
  while (repo.strategies.countActive(selfKey) > SELF_STRATEGY_MAX_ACTIVE) {
    const retired = repo.strategies.retireWeakest(selfKey);
    if (!retired) break;
    recordSelfEvent(deps, {
      selfKey,
      actor: 'system',
      action: 'strategy.retire',
      targetKind: 'strategy',
      targetId: retired.id,
      summary: retired.statement,
    });
  }
}

/** 用户确认待定反思：叙事生效，版本号至少前进一版 */
export function applyPendingReflection(deps: ServiceDeps, id: string): SelfReflection | null {
  const repo = createSelfRepository(deps.db);
  const reflection = repo.reflections.findById(id);
  if (!reflection || reflection.status !== 'pending') return null;
  const profile = repo.profile.find(reflection.selfKey);
  if (!profile) return null;
  const version = Math.max(profile.narrativeVersion + 1, reflection.narrativeVersion);
  setSelfNarrative(deps, reflection.selfKey, reflection.narrativeAfter, version);
  repo.profile.markReflected(reflection.selfKey, new Date().toISOString());
  const updated = repo.reflections.updateStatus(id, 'applied');
  recordSelfEvent(deps, {
    selfKey: reflection.selfKey,
    actor: 'user',
    action: 'reflect.apply',
    targetKind: 'reflection',
    targetId: id,
    summary: `第 ${version} 版叙事确认生效`,
  });
  return updated;
}

export function rejectPendingReflection(deps: ServiceDeps, id: string): SelfReflection | null {
  const repo = createSelfRepository(deps.db);
  const reflection = repo.reflections.findById(id);
  if (!reflection || reflection.status !== 'pending') return null;
  const updated = repo.reflections.updateStatus(id, 'rejected');
  recordSelfEvent(deps, {
    selfKey: reflection.selfKey,
    actor: 'user',
    action: 'reflect.reject',
    targetKind: 'reflection',
    targetId: id,
    summary: '用户拒绝本次叙事更新',
  });
  return updated;
}

/** 回滚：把任意历史叙事恢复为当前版本（新增 corrective 记录，版本 +1） */
export function restoreNarrative(
  deps: ServiceDeps,
  selfKey: string,
  reflectionId: string,
): SelfReflection | null {
  const repo = createSelfRepository(deps.db);
  const target = repo.reflections.findById(reflectionId);
  const profile = repo.profile.find(selfKey);
  if (!target || target.selfKey !== selfKey || !profile) return null;
  const version = profile.narrativeVersion + 1;
  const reflection = repo.reflections.add({
    selfKey,
    kind: 'corrective',
    summary: `回滚到第 ${target.narrativeVersion} 版叙事`,
    narrativeBefore: profile.narrative,
    narrativeAfter: target.narrativeAfter,
    narrativeVersion: version,
    status: 'applied',
    memoryCount: 0,
    watermarkMemoryId: target.watermarkMemoryId,
  });
  setSelfNarrative(deps, selfKey, target.narrativeAfter, version);
  repo.profile.markReflected(selfKey, new Date().toISOString());
  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: 'reflect.apply',
    targetKind: 'reflection',
    targetId: reflection.id,
    summary: `回滚到第 ${target.narrativeVersion} 版`,
  });
  return reflection;
}
