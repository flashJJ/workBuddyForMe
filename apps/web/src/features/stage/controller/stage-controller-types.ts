/** 舞台控制器类型契约（从 use-stage-controller.ts 外提，守 260 行预警） */
import type { ExpressionTag } from '@/features/avatar';
import type {
  StageCastMember,
  StageDirection,
  StageExpressionIntensity,
  StageMotionGroup,
  StageScenePayload,
  StageSlot,
  StageSlotPlacement,
} from '@wbfm/shared/schemas';
import type { StageClearSpeech } from '../stage-runtime/use-stage-speech-state';

export type StagePowerMode = 'live' | 'portrait';

/** mock=本地演示（M1）；run=真实协作 run（M2）；meeting=多助手会议（M3）；theater=内置小剧场（M4）；script=今晚有戏（M5） */
export type StageMode = 'mock' | 'run' | 'meeting' | 'theater' | 'script';
export type StageRunStatus = 'connecting' | 'running' | 'done' | 'failed';

export interface StageLine {
  slot: StageSlot;
  text: string;
  speechId: number;
}

export interface StageController {
  mode: StageMode;
  payload: StageScenePayload;
  setPayload: (p: StageScenePayload) => void;
  cast: StageCastMember[];
  focus: StageSlot | null;
  expressions: Record<StageSlot, ExpressionTag>;
  /** 表情强度（1 轻 / 2 中 / 3 强）；VRM 使用，Live2D 忽略 */
  expressionIntensities: Record<StageSlot, StageExpressionIntensity>;
  motions: Record<StageSlot, StageMotionGroup>;
  speech: Record<StageSlot, string | null>;
  /** run 模式最近一句台词（散焦后对话框仍挂住，直到下一句） */
  lastLine: { slot: StageSlot; text: string } | null;
  runStatus: StageRunStatus | null;
  setRunStatus: (s: StageRunStatus) => void;
  applyDirection: (d: StageDirection) => void;
  speakingSlot: StageSlot | null;
  powerMode: StagePowerMode;
  /** 是否由帧率看门狗自动降级（用于操作台提示与一键恢复） */
  autoDegraded: boolean;
  uiHidden: boolean;
  controlsVisible: boolean;
  nextSpeaker: () => void;
  /** 说一句台词；传 slot 可指定角色（点击角色时用），返回实际发言的槽位与文本 */
  sayLine: (slot?: StageSlot) => StageLine | null;
  /** 台词播完/取消后清口型；省略 slot 清全部；speechId 防止旧回调清掉新发言 */
  clearSpeech: StageClearSpeech;
  showSpeech: (slot: StageSlot, text: string, ttlMs?: number) => number;
  cycleExpression: () => void;
  defocus: () => void;
  setPowerMode: (mode: StagePowerMode) => void;
  toggleUi: () => void;
  patchPlacement: (slot: StageSlot, placement: StageSlotPlacement) => void;
  zoomSceneBy: (delta: number) => void;
  /** v6.0 M5：镜头预设直接落到画面缩放 */
  setSceneZoom: (zoom: number) => void;
  levelReader: (slot: StageSlot) => () => number;
  loadPayload: (payload: StageScenePayload) => void;
  poke: () => void;
}
