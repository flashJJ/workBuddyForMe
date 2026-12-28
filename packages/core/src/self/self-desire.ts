import { createSelfRepository } from '@wbfm/database';
import { localDateKey } from '@wbfm/shared/schemas';
import type {
  SelfDesire,
  SelfDesireKind,
  SelfDesireStatus,
} from '@wbfm/shared/types';
import {
  SELF_DESIRE_MAX_CHARS,
  SELF_DESIRE_MAX_OPEN,
  SELF_DESIRE_TTL_DAYS,
  SELF_EXPRESSION_DAILY_MAX,
  SELF_EXPRESSION_MIN_GAP_MINUTES,
  SELF_EXPRESSION_MIN_INTENSITY,
} from '@wbfm/shared/constants';
import type { ServiceDeps } from '../services/base/deps';
import { createSettingsService } from '../services/settings/settings-service';
import { recordSelfEvent } from './self-audit';
import { resolveSelfKey } from './self-key';

/**
 * v5.8 心愿：创建/状态流转 + 自发表达领取。
 * 表达额度以 avatar_self_events 的 desire.express 记录为准：
 * 最小间隔 20 分钟、每日 ≤6 次、强度 ≥0.6。
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function clipContent(content: string): string {
  return content.trim().slice(0, SELF_DESIRE_MAX_CHARS);
}

export interface AddSelfDesireInput {
  kind: SelfDesireKind;
  content: string;
  intensity?: number;
  selfKey?: string;
  now?: Date;
}

export function addSelfDesire(deps: ServiceDeps, input: AddSelfDesireInput): SelfDesire {
  const now = input.now ?? new Date();
  const selfKey = input.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  repo.profile.ensure({
    selfKey,
    displayName: '她',
  });
  const desire = repo.desires.add({
    selfKey,
    kind: input.kind,
    content: clipContent(input.content),
    intensity: input.intensity ?? 0.5,
    source: 'manual',
    expiresAt: new Date(now.getTime() + SELF_DESIRE_TTL_DAYS * DAY_MS).toISOString(),
  });
  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: 'desire.create',
    targetKind: 'desire',
    targetId: desire.id,
    summary: `用户添加心愿：${desire.content}`,
  });
  return desire;
}

export function listSelfDesires(
  deps: ServiceDeps,
  options: { selfKey?: string; status?: SelfDesireStatus; limit?: number } = {},
): SelfDesire[] {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  return createSelfRepository(deps.db).desires.list(selfKey, {
    status: options.status,
    limit: options.limit,
  });
}

export function setSelfDesireStatus(
  deps: ServiceDeps,
  id: string,
  status: SelfDesireStatus,
  options: { selfKey?: string; actor?: 'self' | 'user' | 'system'; intensity?: number } = {},
): SelfDesire | null {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  const existing = repo.desires.findById(id);
  if (!existing || existing.selfKey !== selfKey) return null;
  const intensity =
    options.intensity === undefined
      ? undefined
      : Math.min(1, Math.max(0, options.intensity));
  const updated = repo.desires.update(id, { status, intensity });
  if (!updated) return null;
  const action =
    status === 'satisfied' ? 'desire.satisfy' : status === 'dropped' ? 'desire.drop' : 'desire.update';
  recordSelfEvent(deps, {
    selfKey,
    actor: options.actor ?? 'user',
    action,
    targetKind: 'desire',
    targetId: id,
    summary: `${updated.content} → ${status}`,
  });
  return updated;
}

export interface ClaimSelfExpressionOptions {
  selfKey?: string;
  now?: Date;
}

/**
 * 领取一次自发表达：服务端统一校验开关、档案、冷却、每日额度与强度。
 * 返回 null 表示本轮静默（前端不展示、不重试到下一个周期）。
 */
export function claimSelfExpression(
  deps: ServiceDeps,
  options: ClaimSelfExpressionOptions = {},
): SelfDesire | null {
  const settings = createSettingsService(deps).get();
  if (settings.selfMemoryEnabled === false || settings.selfIdleExpressionEnabled === false) {
    return null;
  }
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const now = options.now ?? new Date();
  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.find(selfKey);
  if (!profile || profile.status !== 'active') return null;

  repo.desires.expireOverdue(selfKey, now.toISOString());
  const expressEvents = repo.events
    .list(selfKey, 200)
    .filter((event) => event.action === 'desire.express');
  const latest = expressEvents[0];
  if (latest) {
    const elapsedMinutes = (now.getTime() - Date.parse(latest.createdAt)) / 60_000;
    if (elapsedMinutes < SELF_EXPRESSION_MIN_GAP_MINUTES) return null;
  }
  const day = localDateKey(now.getTime());
  const todayCount = expressEvents.filter((event) => localDateKey(Date.parse(event.createdAt)) === day).length;
  if (todayCount >= SELF_EXPRESSION_DAILY_MAX) return null;

  const desire = repo.desires.pickActionable(selfKey, now.toISOString());
  if (!desire || desire.intensity < SELF_EXPRESSION_MIN_INTENSITY) return null;

  repo.desires.recordAct(desire.id, now.toISOString());
  recordSelfEvent(deps, {
    selfKey,
    actor: 'self',
    action: 'desire.express',
    targetKind: 'desire',
    targetId: desire.id,
    summary: desire.content,
    at: now.toISOString(),
  });
  return desire;
}

/** 面板用：当前 open 数量与当日已表达次数（M7 统计卡） */
export function selfExpressStats(
  deps: ServiceDeps,
  options: { selfKey?: string; now?: Date } = {},
): { open: number; expressedToday: number } {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const now = options.now ?? new Date();
  const repo = createSelfRepository(deps.db);
  const day = localDateKey(now.getTime());
  const expressedToday = repo.events
    .list(selfKey, 200)
    .filter((event) => event.action === 'desire.express' && localDateKey(Date.parse(event.createdAt)) === day).length;
  return { open: Math.min(repo.desires.countOpen(selfKey), SELF_DESIRE_MAX_OPEN), expressedToday };
}
