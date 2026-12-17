import type { PetPerformanceAction } from '@wbfm/shared/schemas';
import { parseScriptMotionReference } from '@/features/avatar';
import type { MotionCompletionReceipt, PetDirectiveOutcome } from '../contracts/pet-directive-outcome';

export interface MotionDirectiveController {
  playScriptMotion?(id: string, options?: { loop?: boolean; fadeMs?: number }): boolean;
  playScriptMotionDirective?(
    id: string,
    options?: { loop?: boolean; fadeMs?: number; signal?: AbortSignal; requestKey?: string },
  ): Promise<
    | { ok: true; resolvedId: string; durationMs: number; completion?: 'completed' | 'stopped' | 'loop-started' }
    | { ok: false; reason?: string; detail: string }
  >;
  playVrmaDirective?(
    id: string,
    requestKey: string,
    options?: { loop?: boolean; fadeMs?: number; signal?: AbortSignal; purpose?: 'story' | 'preview' },
  ): Promise<
    | { ok: true; completion?: 'completed' | 'loop-started' | 'stopped'; clipName?: string | null; durationMs?: number | null }
    | { ok: false; reason?: string; detail: string }
  >;
}

export interface MotionDirectiveEnv {
  controller: MotionDirectiveController | null;
  signal?: AbortSignal;
  isCancelled?: () => boolean;
  requestKey?: string;
  onVrmaStarted?: (requestKey: string, loop: boolean) => void;
  /** U2-2：统一 VRMA/程序化完成回执；只读诊断，不影响原有 outcome 形状。 */
  onMotionReceipt?: (receipt: MotionCompletionReceipt) => void;
}

function unsupported(detail: string): PetDirectiveOutcome {
  return { ok: false, reason: 'unsupported_avatar', detail };
}

function cancelled(): PetDirectiveOutcome {
  return { ok: false, reason: 'cancelled', detail: '表演已取消', status: 'aborted' };
}

function emit(env: MotionDirectiveEnv, receipt: MotionCompletionReceipt): void {
  try {
    env.onMotionReceipt?.(receipt);
  } catch {
    // 回执诊断不能阻断动作主链路。
  }
}

/** motion 行为轴：vrma: 走目录/按需加载，其余 ID 保持旧程序化播放，但回传统一完成回执。 */
export async function executeMotionDirective(
  command: Extract<PetPerformanceAction, { kind: 'motion' }>,
  env: MotionDirectiveEnv,
): Promise<PetDirectiveOutcome> {
  const controller = env.controller;
  const reference = parseScriptMotionReference(command.id);
  if (!reference) return unsupported(`动作引用非法 ${command.id}`);
  const loop = command.loop === true;
  const requestKey = env.requestKey ?? `${reference.kind === 'vrma' ? 'vrma' : 'motion'}:${command.id}`;
  if (reference.kind === 'vrma') {
    const failReceipt = (state: 'failed' | 'cancelled'): MotionCompletionReceipt => ({
      backend: 'vrma', assetId: command.id, resolvedId: command.id, requestKey, loop, state,
    });
    if (!controller?.playVrmaDirective) {
      emit(env, failReceipt('failed'));
      return unsupported('当前形象不支持显式 VRMA 动作');
    }
    if (env.isCancelled?.()) {
      emit(env, failReceipt('cancelled'));
      return cancelled();
    }
    env.onVrmaStarted?.(requestKey, loop);
    const result = await controller.playVrmaDirective(command.id, requestKey, {
      loop: command.loop,
      fadeMs: command.fadeMs,
      signal: env.signal,
      ...(command.purpose ? { purpose: command.purpose } : {}),
    });
    if (!result.ok) {
      const isCancelled = result.reason === 'cancelled' || env.isCancelled?.();
      emit(env, failReceipt(isCancelled ? 'cancelled' : 'failed'));
      return isCancelled
        ? cancelled()
        : unsupported(result.detail || `动作 ${command.id} 播放失败`);
    }
    const clipName = typeof result.clipName === 'string' && result.clipName.trim()
      ? result.clipName : undefined;
    const durationMs = typeof result.durationMs === 'number' && Number.isFinite(result.durationMs) &&
      result.durationMs > 0 ? Math.round(result.durationMs) : undefined;
    const state = env.isCancelled?.()
      ? 'cancelled'
      : result.completion ?? (loop ? 'loop-started' : 'completed');
    emit(env, {
      backend: 'vrma',
      assetId: command.id,
      resolvedId: clipName ?? command.id,
      requestKey,
      ...(clipName ? { clipName } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      loop,
      state,
    });
    return env.isCancelled?.() ? cancelled() : { ok: true };
  }

  const failReceipt = (state: 'failed' | 'cancelled'): MotionCompletionReceipt => ({
    backend: 'procedural', assetId: command.id, resolvedId: reference.id, requestKey, loop, state,
  });
  if (!controller?.playScriptMotionDirective && !controller?.playScriptMotion) {
    emit(env, failReceipt('failed'));
    return unsupported('当前形象不支持动作指令');
  }
  if (env.isCancelled?.()) {
    emit(env, failReceipt('cancelled'));
    return cancelled();
  }
  if (controller.playScriptMotionDirective) {
    const result = await controller.playScriptMotionDirective(reference.id, {
      loop: command.loop,
      fadeMs: command.fadeMs,
      signal: env.signal,
      requestKey,
    });
    if (!result.ok) {
      const isCancelled = result.reason === 'cancelled' || env.isCancelled?.();
      emit(env, failReceipt(isCancelled ? 'cancelled' : 'failed'));
      return isCancelled
        ? cancelled()
        : unsupported(result.detail || `动作 ${command.id} 播放失败`);
    }
    const state = env.isCancelled?.()
      ? 'cancelled'
      : result.completion ?? (loop ? 'loop-started' : 'completed');
    emit(env, {
      backend: 'procedural',
      assetId: command.id,
      resolvedId: result.resolvedId,
      requestKey,
      durationMs: result.durationMs,
      loop,
      state,
    });
    return env.isCancelled?.() ? cancelled() : { ok: true };
  }
  const played = controller.playScriptMotion?.(reference.id, {
    loop: command.loop,
    fadeMs: command.fadeMs,
  }) ?? false;
  if (!played) {
    emit(env, failReceipt('failed'));
    return unsupported(`动作 ${command.id} 播放失败`);
  }
  emit(env, {
    backend: 'procedural',
    assetId: command.id,
    resolvedId: reference.id,
    requestKey,
    loop,
    // 旧同步槽没有完成通知：如实标 started，不冒充 completed；loop 仍可标 loop-started。
    state: env.isCancelled?.() ? 'cancelled' : (loop ? 'loop-started' : 'started'),
  });
  return env.isCancelled?.() ? cancelled() : { ok: true };
}
