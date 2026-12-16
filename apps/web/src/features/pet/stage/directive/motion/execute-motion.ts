import type { PetPerformanceAction } from '@wbfm/shared/schemas';
import { parseScriptMotionReference } from '@/features/avatar';
import type { PetDirectiveOutcome } from '../contracts/pet-directive-outcome';

export interface MotionDirectiveController {
  playScriptMotion?(id: string, options?: { loop?: boolean; fadeMs?: number }): boolean;
  playVrmaDirective?(
    id: string,
    requestKey: string,
    options?: { loop?: boolean; fadeMs?: number; signal?: AbortSignal; purpose?: 'story' | 'preview' },
  ): Promise<{ ok: true } | { ok: false; reason?: string; detail: string }>;
}

export interface MotionDirectiveEnv {
  controller: MotionDirectiveController | null;
  signal?: AbortSignal;
  isCancelled?: () => boolean;
  requestKey?: string;
  onVrmaStarted?: (requestKey: string, loop: boolean) => void;
}

function unsupported(detail: string): PetDirectiveOutcome {
  return { ok: false, reason: 'unsupported_avatar', detail };
}

function cancelled(): PetDirectiveOutcome {
  return { ok: false, reason: 'cancelled', detail: '表演已取消', status: 'aborted' };
}

/** motion 行为轴：vrma: 走目录/按需加载，其余 ID 保持旧程序化播放。 */
export async function executeMotionDirective(
  command: Extract<PetPerformanceAction, { kind: 'motion' }>,
  env: MotionDirectiveEnv,
): Promise<PetDirectiveOutcome> {
  const controller = env.controller;
  const reference = parseScriptMotionReference(command.id);
  if (!reference) return unsupported(`动作引用非法 ${command.id}`);
  if (reference.kind === 'vrma') {
    if (!controller?.playVrmaDirective) return unsupported('当前形象不支持显式 VRMA 动作');
    if (env.isCancelled?.()) return cancelled();
    const requestKey = env.requestKey ?? `vrma:${command.id}`;
    env.onVrmaStarted?.(requestKey, command.loop === true);
    const result = await controller.playVrmaDirective(command.id, requestKey, {
      loop: command.loop,
      fadeMs: command.fadeMs,
      signal: env.signal,
      ...(command.purpose ? { purpose: command.purpose } : {}),
    });
    if (!result.ok) {
      return result.reason === 'cancelled' || env.isCancelled?.()
        ? cancelled()
        : unsupported(result.detail || `动作 ${command.id} 播放失败`);
    }
    return env.isCancelled?.() ? cancelled() : { ok: true };
  }
  if (!controller?.playScriptMotion) return unsupported('当前形象不支持动作指令');
  const played = controller.playScriptMotion(reference.id, {
    loop: command.loop,
    fadeMs: command.fadeMs,
  });
  return played ? { ok: true } : unsupported(`动作 ${command.id} 播放失败`);
}
