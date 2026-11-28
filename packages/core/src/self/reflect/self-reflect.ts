import { createAssistantRepository, createSelfRepository } from '@wbfm/database';
import type { TraceHandle } from '@wbfm/ai';
import {
  SELF_REFLECT_MANUAL_COOLDOWN_MINUTES,
  SELF_REFLECT_MIN_HOURS,
  SELF_REFLECT_MIN_NEW_MEMORIES,
} from '@wbfm/shared/constants';
import type { ResolvedChatTarget } from '../../chat/context/model-resolver';
import { resolveChatTarget } from '../../chat/context/model-resolver';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { recordSelfEvent } from '../self-audit';
import { resolveSelfKey } from '../self-key';
import { applyReflection, type AppliedReflection } from './self-reflect-apply';
import { generateReflection } from './self-reflect-prompt';

/**
 * v5.8 反思触发与运行：
 * - dreaming 空闲窗口调用，每日 ≤1 次；手动 force 最快 1 小时一次；
 * - 新增有效自传体记忆 ≥3 才自动触发；
 * - 任何失败只告警，不阻塞其他整理任务。
 */

export * from './self-reflect-prompt';
export * from './self-reflect-apply';

const HOUR_MS = 60 * 60 * 1000;

export interface ShouldReflectResult {
  ok: boolean;
  selfKey: string;
  reason: 'ok' | 'disabled' | 'no-profile' | 'throttled' | 'not-enough';
  freshMemories: number;
}

function hoursSince(iso: string | null, now: Date): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return Number.POSITIVE_INFINITY;
  return (now.getTime() - timestamp) / HOUR_MS;
}

/** 触发判定：开关、档案、节流、新增记忆门槛；force 绕过记忆门槛但不绕过 1 小时冷却 */
export function shouldReflect(
  deps: ServiceDeps,
  options: { force?: boolean; now?: Date } = {},
): ShouldReflectResult {
  const now = options.now ?? new Date();
  const selfKey = resolveSelfKey(deps);
  const settings = createSettingsService(deps).get();
  if (settings.selfMemoryEnabled === false || settings.selfReflectEnabled === false) {
    return { ok: false, selfKey, reason: 'disabled', freshMemories: 0 };
  }
  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.find(selfKey);
  if (!profile || profile.status !== 'active') {
    return { ok: false, selfKey, reason: 'no-profile', freshMemories: 0 };
  }
  const minimumHours = options.force
    ? SELF_REFLECT_MANUAL_COOLDOWN_MINUTES / 60
    : SELF_REFLECT_MIN_HOURS;
  if (hoursSince(profile.lastReflectedAt, now) < minimumHours) {
    return { ok: false, selfKey, reason: 'throttled', freshMemories: 0 };
  }
  const latest = repo.reflections.list(selfKey, 1)[0];
  const watermark = latest?.watermarkMemoryId ? Number(latest.watermarkMemoryId) : 0;
  const active = repo.memories.list(selfKey, { status: 'active', limit: 200 });
  const freshMemories = active.filter((item) => Number(item.id) > watermark).length;
  if (!options.force && freshMemories < SELF_REFLECT_MIN_NEW_MEMORIES) {
    return { ok: false, selfKey, reason: 'not-enough', freshMemories };
  }
  return { ok: true, selfKey, reason: 'ok', freshMemories };
}

/** 反思/觉醒共用的模型目标解析：优先记忆已启用的助手，失败返回 null（调用方降级） */
export function resolveSelfChatTarget(deps: ServiceDeps): ResolvedChatTarget | null {
  const assistants = createAssistantRepository(deps.db).list();
  const assistant = assistants.find((item) => item.memoryEnabled) ?? assistants[0];
  if (!assistant) return null;
  try {
    return resolveChatTarget(deps, assistant);
  } catch {
    return null;
  }
}

export interface RunSelfReflectionOptions {
  force?: boolean;
  now?: Date;
  signal?: AbortSignal;
  traceParent?: TraceHandle | null;
}

/** 离线入口：dreaming 同窗口调用；任何失败只告警，不阻塞其他整理任务 */
export async function runSelfReflection(
  deps: ServiceDeps,
  options: RunSelfReflectionOptions = {},
): Promise<AppliedReflection | null> {
  const check = shouldReflect(deps, { force: options.force, now: options.now });
  if (!check.ok) return null;
  try {
    const repo = createSelfRepository(deps.db);
    const profile = repo.profile.find(check.selfKey)!;
    const memories = repo.memories.listRecentActive(check.selfKey, 20);
    const desires = repo.desires.list(check.selfKey, { status: 'open', limit: 5 });
    const strategies = repo.strategies.list(check.selfKey, { status: 'active', limit: 8 });
    const target = resolveSelfChatTarget(deps);
    if (!target) return null;
    const output = await generateReflection({
      target,
      profile,
      memories,
      desires,
      strategies,
      signal: options.signal,
      traceParent: options.traceParent,
    });
    return applyReflection(deps, {
      selfKey: check.selfKey,
      output,
      watermarkMemoryId: repo.memories.maxId(check.selfKey),
      memoryCount: check.freshMemories,
      now: options.now,
    });
  } catch (error) {
    recordSelfEvent(deps, {
      selfKey: check.selfKey,
      actor: 'system',
      action: 'reflect.failed',
      summary: error instanceof Error ? error.message : String(error),
    });
    console.warn(
      `[wbfm] 自我反思失败：${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}
