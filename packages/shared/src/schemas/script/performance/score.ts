/**
 * v6.0 M0：演出谱（PerformanceScore）契约。
 *
 * 剧本仍是创作单位（beats）；演出谱是执行单位（按轨道排好的时间轴）。
 * 编译只做纯数据变换，不依赖渲染，可在单测里断言（见 02 §2）。
 */

import type {
  BehaviorCue,
  CameraCue,
  ExpressionCue,
  GestureCue,
  LineCue,
  LookCue,
  MotionCue,
  MoveCue,
  PoseCue,
  PropCue,
  ScaleCue,
  SequenceCue,
  SoundCue,
  SpeakCue,
} from '../cues';
import type { ShowType, StageLightingPreset } from '../show';

export interface ScoreStep<T> {
  /** 相对场景起点的毫秒 */
  at: number;
  cue: T;
}

export type BodyScoreCue = PoseCue | GestureCue | MotionCue | BehaviorCue | SequenceCue | ScaleCue;
export type FaceScoreCue = ExpressionCue | LookCue;
export type LineScoreCue = LineCue | SpeakCue;

export interface PerformanceTracks {
  body: ScoreStep<BodyScoreCue>[];
  space: ScoreStep<MoveCue>[];
  props: ScoreStep<PropCue>[];
  camera: ScoreStep<CameraCue>[];
  audio: ScoreStep<SoundCue>[];
  face: ScoreStep<FaceScoreCue>[];
  lines: ScoreStep<LineScoreCue>[];
}

/** 被忽略/降级的 cue：只做观测，不中断整场 */
export interface PerformanceIgnoredCue {
  at: number;
  kind: string;
  reason: string;
}

export interface PerformanceScore {
  sceneId: string;
  schemaVersion: number;
  showType: ShowType;
  /** v6.0 M2：灯光情绪（显式 stage.lighting 优先，否则按 ShowType 派生） */
  lighting: StageLightingPreset;
  /** 场景总时长：所有 cue 的最晚结束时间 */
  durationMs: number;
  tracks: PerformanceTracks;
  ignored: PerformanceIgnoredCue[];
}
