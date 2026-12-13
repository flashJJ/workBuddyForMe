import type { Scene, StageLightingPreset, StageSlot, StageSlotPlacement } from '@wbfm/shared/schemas';
import type { StageMotionCue } from '../theater/stage-motion-cue';
import type { ScriptCast } from './script-cast';
import type { StageDegradedCue } from './script-motion';
import type { StagePropPlanItem } from '../props';
import type { StagePropCue, StageSceneCue } from './script-prop';
import type { StageScaleState } from './cues/use-stage-scale-cues';
import type { ScriptSoundCue } from './script-bgm';
import type { StageDirectorState } from './director';

/** v6.0 M5：舞台脚本播放器对外状态（从 use-stage-script 拆出，控制单文件行数） */
export interface StageScriptPlayer {
  scene: Scene | null;
  cast: ScriptCast;
  index: number;
  total: number;
  current: { slot: StageSlot; text: string } | null;
  motionCues: Partial<Record<StageSlot, StageMotionCue>>;
  motionKeys: Partial<Record<StageSlot, number>>;
  /** v6.1 L1：每个槽最近一次道具指令（仅 VRM 执行） */
  propCues: Partial<Record<StageSlot, StagePropCue>>;
  propKeys: Partial<Record<StageSlot, number>>;
  /** S3：座椅独立通道（sit/stand/hide） */
  seatCues: Partial<Record<StageSlot, StagePropCue>>;
  seatKeys: Partial<Record<StageSlot, number>>;
  /** v6.10：每个槽最近一次场景组指令（scene cue；null = 收起） */
  sceneCues: Partial<Record<StageSlot, StageSceneCue>>;
  /** v6.11：每个槽最近一次缩放指令（scale cue；缺省 = 常规尺寸） */
  scales: Partial<Record<StageSlot, StageScaleState>>;
  /** v6.2 M3：舞台共享道具（桌/落点件单实例渲染） */
  stageProps: readonly StagePropPlanItem[];
  /** v6.1 L5：剧本 BGM 事件（sound cue） */
  soundCue: ScriptSoundCue | null;
  positions: Partial<Record<StageSlot, StageSlotPlacement>>;
  propLabel: string | null;
  lighting: StageLightingPreset;
  /** v6.1 L5：镜头/灯光声明值与 dev 覆盖 */
  director: StageDirectorState;
  playing: boolean;
  ended: boolean;
  /** 降级总数（degradedCues 的 count 之和） */
  degraded: number;
  /** 可读降级清单：按 kind + id 去重计数，保持出现顺序 */
  degradedCues: readonly StageDegradedCue[];
  ready: boolean;
  readyCount: number;
  readyTotal: number;
  markActorReady: (slot: StageSlot) => void;
  /** v6.13 M2：模型加载失败（客串降级为画外音） */
  markActorFailed: (slot: StageSlot) => void;
  /** v6.13 M4：加载失败的席位（面板展示客串状态） */
  failedActors: readonly StageSlot[];
  restart: () => void;
  toggle: () => void;
}
