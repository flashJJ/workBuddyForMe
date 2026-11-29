/** v3.0 T0.4：VRM 适配器使用的最小控制器能力与 pose 预设。 */

import type {
  ExpressionTag,
  MotionDirection,
  ScriptGesture,
} from '@wbfm/shared/schemas';

/** 适配器实际用到的最小控制器能力（VrmController 结构兼容） */
export interface VrmCueTarget {
  playSquash?(): void;
  tap?(): void;
  flashExpression(tag: ExpressionTag, durationMs: number): void;
  setExpression?(tag: ExpressionTag): void;
  setGaze?(nx: number, ny: number): void;
  setSleeping?(sleeping: boolean): void;
  setFaceAway?(away: boolean): void;
  playGesture?(gesture: ScriptGesture, intensity?: number): boolean;
  playMotion?(
    motion: string,
    options?: { loop?: boolean; fadeMs?: number; direction?: MotionDirection },
  ): boolean;
  /** P8：停止剧本动作专用槽（按 id 匹配，避免抢停其他场景的循环动作） */
  stopScriptMotion?(motion?: string): boolean;
  /** M0c：L3 分层行为（behavior.*），由动效库推进 enter/loop/exit */
  playBehavior?(behavior: string): boolean;
  /** 场景 cue：强制接管并清空队列，避免连续点击/场景拥塞 */
  playBehaviorNow?(behavior: string): boolean;
  /** P3：场景结束时停行为，让 loop 阶段进入 exit 回待机 */
  stopBehavior?(behavior?: string, clearQueue?: boolean): boolean;
  /** S3：手持道具 attach/detach（id 由 prop-manifest 白名单校验） */
  attachProp?(id: string, on?: boolean): Promise<boolean>;
  /** S4：场景道具 show/hide */
  showProp?(id: string, on?: boolean): Promise<boolean>;
  /** T2.5：坐姿锚点（null 恢复站立）；缺失时跳过 */
  setSeat?(mode: 'sill' | 'desk' | null): void;
}

/** pose 预设 → 现有控制器调用（T0.5 的场景常量引用这些 id） */
export interface PosePresetActions {
  squash?: boolean;
  tap?: boolean;
  sleeping?: boolean;
  faceAway?: boolean;
  /** 坐窗沿 / 坐桌沿 / 站起 */
  seat?: 'sill' | 'desk' | null;
}

export const BUILTIN_POSE_PRESETS: Readonly<Record<string, PosePresetActions>> = {
  squash: { squash: true },
  tap: { tap: true },
  sleep: { sleeping: true },
  wake: { sleeping: false },
  'face-away': { faceAway: true },
  'face-front': { faceAway: false },
  'sit-sill': { seat: 'sill' },
  'sit-desk': { seat: 'desk' },
  stand: { seat: null },
};
