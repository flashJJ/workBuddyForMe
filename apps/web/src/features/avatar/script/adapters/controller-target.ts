/** v3.0 T0.7：PetStage 控制器 → VrmCueTarget 的桥接。 */

import type {
  CameraPreset,
  ExpressionTag,
  MotionDirection,
  ScriptGesture,
  StageLightingPreset,
  StagePoint,
} from '@wbfm/shared/schemas';
import type { VrmCueTarget } from './contracts';
import type { StagePropPlacement } from '../../vrm/props/prop-asset';

/** PetStage 控制器的最小结构（VRM/Live2D 均结构兼容；缺失能力静默降级） */
export interface ScriptControllerHandle {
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
  /** P8：剧本动作专用槽（全身 + fade/loop，不占触摸反应）；缺失时回退 playMotion */
  playScriptMotion?(
    motion: string,
    options?: { loop?: boolean; fadeMs?: number; direction?: MotionDirection },
  ): boolean;
  stopScriptMotion?(motion?: string): boolean;
  playVrmaDirective?(
    id: string,
    requestKey: string,
    options?: { loop?: boolean; fadeMs?: number; signal?: AbortSignal },
  ): Promise<{ ok: true } | { ok: false; reason?: string; detail: string }>;
  stopVrmaDirective?(requestKey?: string): boolean;
  getHandProp?(): { hand: 'left' | 'right' | 'both' } | null;
  /** M0c：L3 分层行为（behavior.*） */
  playBehavior?(behavior: string): boolean;
  /** P3：场景 cue 强制接管并清空行为队列 */
  playBehaviorNow?(behavior: string): boolean;
  /** P3：场景结束停行为（按 id 匹配；clearQueue 清空排队） */
  stopBehavior?(behavior?: string, clearQueue?: boolean): boolean;
  /** S3：手持道具 attach/detach */
  attachProp?(id: string, on?: boolean): Promise<boolean>;
  /** S4：场景道具 show/hide */
  showProp?(id: string, on?: boolean): Promise<boolean>;
  /** v6.9：场景组整组摆放 */
  syncStageProps?(placements: readonly StagePropPlacement[]): void;
  /** v6.9.1：按占用者分槽摆放（null/空 = 收起自己那一槽） */
  syncStageScene?(owner: string, placements: readonly StagePropPlacement[] | null): void;
  /** v6.0 M3：使用道具 / 使用姿势 */
  useProp?(id: string): boolean;
  playPose?(id: string, holdMs?: number): boolean;
  /** P8：剧本场次门控（抑制待机余兴/点击兜底） */
  setScriptBusy?(busy: boolean): void;
  /** T2.5：坐姿锚点（null 恢复站立） */
  setSeat?(mode: 'sill' | 'desk' | null): void;
  /** v6.0 M2：画布内走位 */
  moveStageTo?(target: StagePoint, options?: { durationMs?: number }): void;
  stopStageMove?(): void;
  /** v6.0 M2：朝向 / 镜头 / 灯光 */
  setStageFacing?(yaw: number): void;
  setCamera?(preset: CameraPreset, options?: { target?: string; durationMs?: number }): void;
  resetCamera?(): void;
  setLighting?(preset: StageLightingPreset): void;
  /** v6.11：表演缩放 */
  setScale?(multiplier: number, options?: { durationMs?: number }): void;
}

/** 把可空控制器包装成适配器需要的同步接口；方法缺失时静默降级 */
export function createScriptControllerTarget(
  getController: () => ScriptControllerHandle | null,
): VrmCueTarget {
  return {
    playSquash: () => getController()?.playSquash?.(),
    tap: () => getController()?.tap?.(),
    flashExpression: (tag: ExpressionTag, durationMs: number) => {
      getController()?.flashExpression(tag, durationMs);
    },
    setExpression: (tag: ExpressionTag) => getController()?.setExpression?.(tag),
    setGaze: (nx: number, ny: number) => getController()?.setGaze?.(nx, ny),
    setSleeping: (sleeping: boolean) => getController()?.setSleeping?.(sleeping),
    setFaceAway: (away: boolean) => getController()?.setFaceAway?.(away),
    playGesture: (gesture: ScriptGesture, intensity?: number) =>
      getController()?.playGesture?.(gesture, intensity) ?? false,
    playMotion: (
      motion: string,
      opts?: { loop?: boolean; fadeMs?: number; direction?: MotionDirection },
    ) => getController()?.playScriptMotion?.(motion, opts) ?? getController()?.playMotion?.(motion, opts) ?? false,
    stopScriptMotion: (motion?: string) => getController()?.stopScriptMotion?.(motion) ?? false,
    playVrmaDirective: (id, requestKey, options) => {
      const controller = getController();
      return controller?.playVrmaDirective?.(id, requestKey, options)
        ?? Promise.resolve({ ok: false as const, reason: 'unsupported-rig', detail: '当前控制器不支持 VRMA' });
    },
    stopVrmaDirective: (requestKey?: string) => getController()?.stopVrmaDirective?.(requestKey) ?? false,
    getHandProp: () => getController()?.getHandProp?.() ?? null,
    playBehavior: (behavior: string) => getController()?.playBehavior?.(behavior) ?? false,
    playBehaviorNow: (behavior: string) => getController()?.playBehaviorNow?.(behavior) ?? false,
    stopBehavior: (behavior?: string, clearQueue?: boolean) =>
      getController()?.stopBehavior?.(behavior, clearQueue) ?? false,
    attachProp: (id: string, on?: boolean) =>
      getController()?.attachProp?.(id, on) ?? Promise.resolve(false),
    showProp: (id: string, on?: boolean) =>
      getController()?.showProp?.(id, on) ?? Promise.resolve(false),
    syncStageProps: (placements: readonly StagePropPlacement[]) =>
      getController()?.syncStageProps?.(placements),
    syncStageScene: (owner: string, placements: readonly StagePropPlacement[] | null) =>
      getController()?.syncStageScene?.(owner, placements),
    useProp: (id: string) => getController()?.useProp?.(id) ?? false,
    playPose: (id: string, holdMs?: number) => getController()?.playPose?.(id, holdMs) ?? false,
    setSeat: (mode: 'sill' | 'desk' | null) => getController()?.setSeat?.(mode),
    moveStageTo: (target: StagePoint, options?: { durationMs?: number }) =>
      getController()?.moveStageTo?.(target, options),
    stopStageMove: () => getController()?.stopStageMove?.(),
    setStageFacing: (yaw: number) => getController()?.setStageFacing?.(yaw),
    setCamera: (preset: CameraPreset, options?: { target?: string; durationMs?: number }) =>
      getController()?.setCamera?.(preset, options),
    resetCamera: () => getController()?.resetCamera?.(),
    setLighting: (preset: StageLightingPreset) => getController()?.setLighting?.(preset),
    setScale: (multiplier: number, options?: { durationMs?: number }) =>
      getController()?.setScale?.(multiplier, options),
  };
}
