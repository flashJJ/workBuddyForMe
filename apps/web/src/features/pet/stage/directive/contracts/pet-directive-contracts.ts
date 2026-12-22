import type {
  CameraPreset,
  ExpressionTag,
  StageLightingPreset,
  StagePoint,
} from '@wbfm/shared/schemas';
import type { PetStagePropPlacement } from '../prop-plan';
import type { MotionCompletionReceipt } from './pet-directive-outcome';

/** 桌宠控制器的结构化最小面（VRM/Live2D 各自可选实现） */
export interface PetDirectiveController {
  flashExpression?(tag: ExpressionTag, durationMs: number, intensity?: 1 | 2 | 3): void;
  /** v7.71：取消本活动触发的临时表情，恢复基础表情。 */
  clearFlash?(): void;
  stopScriptMotion?(id?: string): boolean;
  clearPose?(id?: string): void;
  stopStageMove?(): void;
  moveRevision?(): number;
  stopMoveIfRevision?(revision: number): boolean;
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
  stopVrmaDirective?(requestKey?: string): boolean;
  playPose?(id: string, holdMs?: number): boolean;
  attachProp?(id: string, on?: boolean, signal?: AbortSignal): Promise<boolean>;
  showProp?(id: string, on?: boolean, signal?: AbortSignal): Promise<boolean>;
  useProp?(id: string): boolean;
  syncStageProps?(placements: readonly PetStagePropPlacement[]): void;
  /** v6.9.1：按占用者分槽摆放（null/空 = 收起自己那一槽） */
  syncStageScene?(owner: string, placements: readonly PetStagePropPlacement[] | null): void;
  moveStageTo?(point: StagePoint, options?: { durationMs?: number }): void;
  setStageFacing?(yaw: number): void;
  /** S3：走近座椅并入座；返回同步受理结果，完成情况读 seatSequence */
  sitAtProp?(id: string): { ok: boolean; reasons: string[] };
  standUp?(): void;
  standUpIfRevision?(revision: number): boolean;
  readonly seatSequence?: { phase: string; failure: string | null } | null;
  readonly seatDebug?: {
    weight?: unknown;
    sequence?: { phase?: unknown; failure?: unknown; revision?: unknown } | null;
  };
  /** 角色当前站位（米制；用于 place 无承托件时的落地锚点） */
  readonly stageMove?: StagePoint;
}

/** 机位 / 灯光桥：只有 VRM 画布接线；Live2D 为 null → unsupported_avatar */
export interface PetStageBridge {
  setCameraPreset(preset: CameraPreset): void;
  setLightingPreset(preset: StageLightingPreset): void;
}

/** 舞台共享落点计划：hook 持有累积状态，commit 时同步给控制器 */
export interface PetPropPlanBridge {
  get(): readonly PetStagePropPlacement[];
  commit(plan: readonly PetStagePropPlacement[]): void;
}

export interface PetDirectiveEnv {
  controller: PetDirectiveController | null;
  showLine: (text: string, durationMs: number) => void;
  stage?: PetStageBridge | null;
  propPlan?: PetPropPlanBridge | null;
  /** sequence 被用户/门控中止时为 true；座椅等待循环据此发起起身 */
  isCancelled?: () => boolean;
  /** 活动取消时中止尚未完成的道具/动作加载。 */
  signal?: AbortSignal;
  /** 本次 directive 播放的精确归属；不等同于 IPC requestId。 */
  requestKey?: string;
  /** 仅用于向 activity 登记本次精确播放 key，供取消时匹配。 */
  onVrmaStarted?: (requestKey: string, loop: boolean) => void;
  /** sit 受理后回报当前座椅 revision，供取消时验证 ownership。 */
  onSitStarted?: (revision: number | null) => void;
  /** moveStageTo 成功后回报实际移动 revision。 */
  onMoveStarted?: (revision: number | null) => void;
  /** U2-2：VRMA/程序化动作完成回执，写入资源关联而非外部 receipt。 */
  onMotionReceipt?: (receipt: MotionCompletionReceipt) => void;
}
