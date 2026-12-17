import { DEFAULT_CROSSFADE_MS, type MotionDirection } from '@wbfm/shared/schemas';
import type { VrmAnimationRuntime } from '../../../animation/adapters/vrm';
import type { BoneMask } from '../../../animation/contracts';

/**
 * P8 桥接点 3：剧本专用动作层。
 *
 * 与待机层的 reaction 槽分离：
 * - 触摸反应仍归 `VrmIdleOverlay`（REACT_MASK，点击触发、到时释放）；
 * - 剧本 `motion` cue 走这里，全身 mask + cue 自带 loop/fadeMs，不与点击互相打断；
 * - 非循环动作在结尾按 fadeMs 淡出后自动释放；循环动作由场景结束显式 stop。
 */

/** 剧本动作默认 mask；持物手由调用方裁剪（prop:hold 优先级更高） */
export const SCRIPT_MOTION_MASK: BoneMask = {
  include: ['spine', 'head', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'],
};
/** 淡入/淡出默认时长；与 M1 过渡矩阵同口径，cue.fadeMs 可覆盖 */
const DEFAULT_FADE_MS = DEFAULT_CROSSFADE_MS;

export interface ScriptMotionSettlementInfo {
  requestedId: string;
  resolvedId: string;
  durationMs: number;
  loop: boolean;
  reason: 'completed' | 'stopped';
}

export type ScriptMotionDirectiveResult =
  | { ok: true; resolvedId: string; durationMs: number; completion: 'completed' | 'stopped' | 'loop-started' }
  | { ok: false; reason?: 'cancelled' | 'unsupported'; detail: string };

export interface ScriptMotionOptions {
  loop?: boolean;
  fadeMs?: number;
  /** v6.0：方向变体；变体缺失时回退基础动作 */
  direction?: MotionDirection;
  /** U2-2：directive requestKey；供逐帧审计把真实 motion 帧关联回 resource link。 */
  requestKey?: string;
  /** U2-2：非循环动作自然结束或被停止时回报，供 directive 完成回执。 */
  onSettled?: (info: ScriptMotionSettlementInfo) => void;
}

interface ScriptMotionState {
  /** 请求的 motion id（用于按场景停用） */
  requestedId: string;
  /** 实际解析到的动作 id（方向变体） */
  id: string;
  elapsedMs: number;
  durationMs: number;
  loop: boolean;
  fadeMs: number;
  directiveKey: string | null;
  onSettled?: (info: ScriptMotionSettlementInfo) => void;
}

export class VrmScriptMotionOverlay {
  private current: ScriptMotionState | null = null;

  constructor(private readonly anim: VrmAnimationRuntime) {}

  /** 播放内部 MOTION；返回 false = 动作未注册 */
  play(id: string, options: ScriptMotionOptions = {}): boolean {
    const motion = this.anim.motions.resolve(id, options.direction);
    if (!(motion && motion.durationMs > 0)) return false;
    if (this.current) this.settle(this.current, 'stopped');
    this.current = {
      requestedId: id,
      id: motion.id,
      elapsedMs: 0,
      durationMs: motion.durationMs,
      loop: options.loop ?? false,
      fadeMs: Math.max(0, options.fadeMs ?? DEFAULT_FADE_MS),
      directiveKey: options.requestKey ?? null,
      onSettled: options.onSettled,
    };
    return true;
  }

  /** U2-2：directive 用完成回执；非 loop 等待自然结束/停止，loop 启动即返回。 */
  async playDirective(
    id: string,
    options: ScriptMotionOptions & { signal?: AbortSignal } = {},
  ): Promise<ScriptMotionDirectiveResult> {
    if (options.signal?.aborted) {
      return { ok: false, reason: 'cancelled', detail: '表演已取消' };
    }
    const loop = options.loop === true;
    let resolveSettled: ((info: ScriptMotionSettlementInfo) => void) | null = null;
    const settled = loop ? null : new Promise<ScriptMotionSettlementInfo>((resolve) => {
      resolveSettled = resolve;
    });
    const played = this.play(id, {
      loop: options.loop,
      fadeMs: options.fadeMs,
      direction: options.direction,
      requestKey: options.requestKey,
      ...(resolveSettled ? { onSettled: resolveSettled } : {}),
    });
    if (!played) return { ok: false, reason: 'unsupported', detail: `动作 ${id} 播放失败` };
    const resolvedId = this.current?.id ?? id;
    const durationMs = this.current?.durationMs ?? 0;
    if (!settled) return { ok: true, resolvedId, durationMs, completion: 'loop-started' };
    const onAbort = () => {
      if (options.requestKey) this.stopDirective(options.requestKey);
      else this.stop(id);
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) onAbort();
    try {
      const info = await settled;
      if (options.signal?.aborted) {
        return { ok: false, reason: 'cancelled', detail: '表演已取消' };
      }
      return {
        ok: true,
        resolvedId: info.resolvedId,
        durationMs: info.durationMs,
        completion: info.reason === 'completed' ? 'completed' : 'stopped',
      };
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  /** 停止；传 id 时只在当前动作匹配时停止（多场景共用时不抢停） */
  stop(id?: string): boolean {
    if (!this.current) return false;
    if (id !== undefined && id !== this.current.id && id !== this.current.requestedId) return false;
    const stopped = this.current;
    this.current = null;
    this.settle(stopped, 'stopped');
    return true;
  }

  /** 仅停止仍由指定 directive key 持有的动作；旧 abort 不误停同 ID 的新动作。 */
  stopDirective(key: string): boolean {
    if (this.current?.directiveKey !== key) return false;
    const stopped = this.current;
    this.current = null;
    this.settle(stopped, 'stopped');
    return true;
  }

  private settle(state: ScriptMotionState, reason: 'completed' | 'stopped'): void {
    try {
      state.onSettled?.({
        requestedId: state.requestedId,
        resolvedId: state.id,
        durationMs: state.durationMs,
        loop: state.loop,
        reason,
      });
    } catch {
      // 完成回调不能阻断动画帧或停止流程。
    }
  }

  get active(): boolean {
    return this.current !== null;
  }

  get motionId(): string | null {
    return this.current?.id ?? null;
  }

  get directiveKey(): string | null {
    return this.current?.directiveKey ?? null;
  }

  get directiveInfo(): {
    key: string; assetId: string; resolvedId: string; loop: boolean; durationMs: number;
  } | null {
    const cur = this.current;
    if (!cur?.directiveKey) return null;
    return {
      key: cur.directiveKey,
      assetId: cur.requestedId,
      resolvedId: cur.id,
      loop: cur.loop,
      durationMs: cur.durationMs,
    };
  }

  /** 每帧推进；mask 可裁剪被更高优先级（prop:hold）占据的区域 */
  update(dtMs: number, mask: BoneMask = SCRIPT_MOTION_MASK): boolean {
    const cur = this.current;
    if (!cur) return false;
    cur.elapsedMs += dtMs;
    // 非循环动作：时长 + 淡出结束后释放，交给待机层重新排期
    if (!cur.loop && cur.elapsedMs >= cur.durationMs + cur.fadeMs) {
      this.current = null;
      this.settle(cur, 'completed');
      return false;
    }
    const weight = this.weight(cur);
    if (weight <= 0) return false;
    this.anim.applyMotion(cur.id, cur.elapsedMs, weight, 0, mask);
    return true;
  }

  /** 开头淡入；非循环动作在结尾同时淡出，循环动作只在开头淡入 */
  private weight(cur: ScriptMotionState): number {
    if (cur.fadeMs <= 0) return 1;
    const fadeIn = Math.min(1, cur.elapsedMs / cur.fadeMs);
    if (cur.loop) return fadeIn;
    const remaining = cur.durationMs + cur.fadeMs - cur.elapsedMs;
    return Math.min(fadeIn, Math.max(0, remaining / cur.fadeMs));
  }
}
