import { createSelfRepository } from '@wbfm/database';
import type { SelfStrategy, SelfStrategyDomain } from '@wbfm/shared/types';
import {
  SELF_STRATEGY_EMA_ALPHA,
  SELF_STRATEGY_MAX_ACTIVE,
  SELF_STRATEGY_MAX_CONFIDENCE,
  SELF_STRATEGY_MIN_CONFIDENCE,
  SELF_STRATEGY_RETIRE_CONFIDENCE,
  SELF_STRATEGY_RETIRE_TRIALS,
  SELF_STRATEGY_STATEMENT_MAX_CHARS,
  SELF_STRATEGY_WEEKLY_DECAY,
} from '@wbfm/shared/constants';
import { clamp } from '@wbfm/shared';
import type { ServiceDeps } from '../services/base/deps';
import { recordSelfEvent } from './self-audit';
import { resolveSelfKey } from './self-key';

/**
 * v5.8 自学习策略（纯函数 + 落库包装）：
 * - 只用可观测行为结果，EMA 更新置信度；
 * - 每周向 0.5 衰减，避免陈旧结论固化；
 * - 低置信度且试次足够时退役；active 上限 12 条。
 */

/** 单次结果后的置信度：成功升、失败降，步长按当前距离走 EMA */
export function nextStrategyConfidence(confidence: number, success: boolean): number {
  const outcome = success ? 1 : 0;
  return clamp(
    confidence + SELF_STRATEGY_EMA_ALPHA * (outcome - confidence),
    SELF_STRATEGY_MIN_CONFIDENCE,
    SELF_STRATEGY_MAX_CONFIDENCE,
  );
}

/** 每周衰减：向 0.5 收敛，不确定性回归中性 */
export function decayedStrategyConfidence(confidence: number): number {
  return clamp(
    0.5 + (confidence - 0.5) * SELF_STRATEGY_WEEKLY_DECAY,
    SELF_STRATEGY_MIN_CONFIDENCE,
    SELF_STRATEGY_MAX_CONFIDENCE,
  );
}

export function shouldRetireStrategy(confidence: number, trials: number): boolean {
  return trials >= SELF_STRATEGY_RETIRE_TRIALS && confidence < SELF_STRATEGY_RETIRE_CONFIDENCE;
}

export interface StrategyOutcomeFields {
  confidence: number;
  trials: number;
  successes: number;
  status: SelfStrategy['status'];
  lastOutcomeAt: string;
}

export function computeStrategyOutcome(
  strategy: Pick<SelfStrategy, 'confidence' | 'trials' | 'successes' | 'status'>,
  success: boolean,
  now = new Date(),
): StrategyOutcomeFields {
  const confidence = nextStrategyConfidence(strategy.confidence, success);
  const trials = strategy.trials + 1;
  return {
    confidence,
    trials,
    successes: strategy.successes + (success ? 1 : 0),
    status: shouldRetireStrategy(confidence, trials) ? 'retired' : strategy.status,
    lastOutcomeAt: now.toISOString(),
  };
}

export interface RecordStrategyOutcomeParams {
  selfKey: string;
  domain: SelfStrategyDomain;
  key: string;
  statement: string;
  success: boolean;
  now?: Date;
}

/** 行为结果回写：策略不存在时先建后算；退役与上限在这里兜底 */
export function recordStrategyOutcome(
  deps: ServiceDeps,
  params: RecordStrategyOutcomeParams,
): SelfStrategy {
  const repo = createSelfRepository(deps.db);
  const now = params.now ?? new Date();
  const existing =
    repo.strategies.findByKey(params.selfKey, params.domain, params.key) ??
    repo.strategies.upsert({
      selfKey: params.selfKey,
      domain: params.domain,
      key: params.key,
      statement: params.statement,
    });
  const fields = computeStrategyOutcome(existing, params.success, now);
  const updated = repo.strategies.update(existing.id, {
    confidence: fields.confidence,
    trials: fields.trials,
    successes: fields.successes,
    status: fields.status,
    lastUsedAt: now.toISOString(),
    lastOutcomeAt: fields.lastOutcomeAt,
  })!;
  recordSelfEvent(deps, {
    selfKey: params.selfKey,
    actor: 'self',
    action: 'strategy.update',
    targetKind: 'strategy',
    targetId: updated.id,
    summary: `${params.success ? '成功' : '失败'}：${updated.statement}`,
  });
  if (updated.status === 'retired' && existing.status !== 'retired') {
    recordSelfEvent(deps, {
      selfKey: params.selfKey,
      actor: 'system',
      action: 'strategy.retire',
      targetKind: 'strategy',
      targetId: updated.id,
      summary: updated.statement,
    });
  }
  while (repo.strategies.countActive(params.selfKey) > SELF_STRATEGY_MAX_ACTIVE) {
    const weakest = repo.strategies.retireWeakest(params.selfKey);
    if (!weakest) break;
    recordSelfEvent(deps, {
      selfKey: params.selfKey,
      actor: 'system',
      action: 'strategy.retire',
      targetKind: 'strategy',
      targetId: weakest.id,
      summary: weakest.statement,
    });
  }
  return updated;
}

export interface UpdateSelfStrategyInput {
  statement?: string;
  locked?: boolean;
  status?: 'active' | 'retired';
}

export interface UpdateSelfStrategyOptions {
  selfKey?: string;
  now?: Date;
}

/**
 * v5.9 用户编辑策略：
 * - 改文案即锁定（locked=1 + edited_at），反思 hints 之后不再覆盖文案；
 * - 解锁只放开文案覆盖，不改置信度；
 * - 退役/恢复与置信度解耦，随时可逆。
 */
export function updateSelfStrategy(
  deps: ServiceDeps,
  id: string,
  input: UpdateSelfStrategyInput,
  options: UpdateSelfStrategyOptions = {},
): SelfStrategy | null {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  const existing = repo.strategies.findById(id);
  if (!existing || existing.selfKey !== selfKey) return null;

  const now = (options.now ?? new Date()).toISOString();
  const fields: Parameters<typeof repo.strategies.update>[1] = {};
  if (input.status) fields.status = input.status;
  if (input.locked !== undefined) fields.locked = input.locked;
  if (input.statement !== undefined) {
    const statement = input.statement.trim().slice(0, SELF_STRATEGY_STATEMENT_MAX_CHARS);
    if (!statement) return null;
    fields.statement = statement;
    fields.locked = true;
    fields.editedAt = now;
  }

  const updated = repo.strategies.update(id, fields);
  if (!updated) return null;
  const summary =
    input.statement !== undefined
      ? `更新：${updated.statement}`
      : input.locked === false
        ? '解锁'
        : input.locked === true
          ? '锁定'
          : updated.status === 'retired'
            ? '退役'
            : '恢复';
  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: input.status === 'retired' ? 'strategy.retire' : 'strategy.update',
    targetKind: 'strategy',
    targetId: id,
    summary: `${summary}：${updated.statement}`.slice(0, 120),
  });
  return updated;
}

/** 面板：用户手动退役一条策略（不改写置信度，保留历史） */
export function retireSelfStrategy(
  deps: ServiceDeps,
  id: string,
  options: { selfKey?: string } = {},
): SelfStrategy | null {
  return updateSelfStrategy(deps, id, { status: 'retired' }, { selfKey: options.selfKey });
}

/** 每周维护：全部 active 策略向 0.5 衰减，触阈值的退役 */
export function decaySelfStrategies(deps: ServiceDeps, selfKey: string): number {
  const repo = createSelfRepository(deps.db);
  let changed = 0;
  for (const strategy of repo.strategies.list(selfKey, { status: 'active', limit: 100 })) {
    const confidence = decayedStrategyConfidence(strategy.confidence);
    if (Math.abs(confidence - strategy.confidence) < 0.0001) continue;
    const retired = shouldRetireStrategy(confidence, strategy.trials);
    repo.strategies.update(strategy.id, {
      confidence,
      status: retired ? 'retired' : strategy.status,
    });
    changed += 1;
    if (retired) {
      recordSelfEvent(deps, {
        selfKey,
        actor: 'system',
        action: 'strategy.retire',
        targetKind: 'strategy',
        targetId: strategy.id,
        summary: strategy.statement,
      });
    }
  }
  return changed;
}
