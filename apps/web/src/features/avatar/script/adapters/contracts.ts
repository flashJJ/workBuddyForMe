/** v3.0 T0.4：VRM 适配器使用的最小控制器能力与 pose 预设。 */

import type {
  CameraPreset,
  ExpressionTag,
  MotionDirection,
  ScriptGesture,
  StageLightingPreset,
  StagePoint,
} from '@wbfm/shared/schemas';
import type { StagePropPlacement } from '../../vrm/props/prop-asset';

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
  /** U3-3b：显式 VRMA 异步播放；requestKey 是场景内每次调用的精确归属。 */
  playVrmaDirective?(
    id: string,
    requestKey: string,
    options?: { loop?: boolean; fadeMs?: number; signal?: AbortSignal },
  ): Promise<{ ok: true } | { ok: false; reason?: string; detail: string }>;
  stopVrmaDirective?(requestKey?: string): boolean;
  /** 只读持物状态：返回当前请求中的手持道具；VRMA 由帧运行时 BoneMask 与 prop:hold 融合。 */
  getHandProp?(): { hand: 'left' | 'right' | 'both' } | null;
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
  /** v6.9：场景组整组摆放（script scene cue） */
  syncStageProps?(placements: readonly StagePropPlacement[]): void;
  /** v6.9.1：按占用者分槽摆放（null/空 = 收起自己那一槽） */
  syncStageScene?(owner: string, placements: readonly StagePropPlacement[] | null): void;
  /** v6.0 M3：使用一次（重置道具动画）；false = 未挂载/无动画 */
  useProp?(id: string): boolean;
  /** v6.0 M3：使用姿势 */
  playPose?(id: string, holdMs?: number): boolean;
  /** T2.5：坐姿锚点（null 恢复站立）；缺失时跳过 */
  setSeat?(mode: 'sill' | 'desk' | null): void;
  /** S3：走向座椅并入座；standUp 起身 */
  sitAtProp?(id: string): { ok: boolean; reasons: string[] };
  standUp?(): void;
  /** v6.0 M2：画布内走位（米制偏移）；缺失时跳过 */
  moveStageTo?(target: StagePoint, options?: { durationMs?: number }): void;
  stopStageMove?(): void;
  /** v6.0 M2：朝向（弧度，0 = 面向观众） */
  setStageFacing?(yaw: number): void;
  /** v6.0 M2：镜头预设；缺失时跳过（2D/Live2D 降级） */
  setCamera?(preset: CameraPreset, options?: { target?: string; durationMs?: number }): void;
  resetCamera?(): void;
  /** v6.0 M2：灯光情绪 */
  setLighting?(preset: StageLightingPreset): void;
  /** v6.11：表演缩放（相对取景基准；1 = 常规） */
  setScale?(multiplier: number, options?: { durationMs?: number }): void;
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
