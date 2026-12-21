/**
 * v3.0 剧本引擎：Cue 契约（M0）。
 *
 * Cue 是最小表现单元，只描述「要什么」，不持有状态、不直接写骨骼/音频；
 * 由 Director 调度、轨道适配器执行。M0 冻结 9 类 cue，S3 增加 prop（手持道具）；
 * sound / effect / move / emit 仅保留类型，运行时忽略并 warn（见 09 文档 §4.2）。
 *
 * v6.0 M0（schema v2）：新增 sequence / camera，扩展 move 与道具交互动作；
 * 这些 cue 先冻结契约，运行期仍忽略，待 M1–M3 接线后逐个启用。
 */

import type { ExpressionTag } from '../../emotion/expression';
import type { PetLinePoolId } from '../../interaction/pet-lines';
import type { MotionDirection } from '../../media/motion-asset';
import type { Condition } from '../conditions';

/** 程序化手势（仅 VRM；Live2D 静默忽略） */
export const SCRIPT_GESTURES = ['nod', 'tilt', 'glanceLeft', 'glanceRight'] as const;
export type ScriptGesture = (typeof SCRIPT_GESTURES)[number];

/** 视线目标（双栈） */
export const SCRIPT_LOOK_TARGETS = ['camera', 'pointer', 'away', 'up', 'down'] as const;
export type ScriptLookTarget = (typeof SCRIPT_LOOK_TARGETS)[number];

/**
 * 道具动作：attach/detach 用于手持道具；show/hide 预留给场景道具（S4）。
 * v6.0 M0 扩展交互动作：hold / use / give / place / put-away（M3 接线）。
 * v7.71 S3：sit / stand 作用于带 seat 锚点的场景座椅，由演员控制器编排走近/起身。
 */
export const SCRIPT_PROP_ACTIONS = [
  'attach',
  'detach',
  'show',
  'hide',
  'hold',
  'use',
  'give',
  'place',
  'put-away',
  'sit',
  'stand',
] as const;
export type ScriptPropAction = (typeof SCRIPT_PROP_ACTIONS)[number];

/** 运行时忽略的 cue：v6.0 M2 已接线 move / camera，剩余类型待后续里程碑 */
export const M0_IGNORED_CUE_KINDS = ['sound', 'effect', 'emit'] as const;
export type M0IgnoredCueKind = (typeof M0_IGNORED_CUE_KINDS)[number];

/** v6.0：动作段落上限；v7.13 放大到 40 步（与 PET_PERFORMANCE_MAX_SEQUENCE_ITEMS 同口径） */
export const SEQUENCE_MAX_STEPS = 40;
export const SEQUENCE_MAX_MS = 180_000;
export const SEQUENCE_INTERRUPT_POLICIES = ['all', 'none'] as const;
export type SequenceInterruptPolicy = (typeof SEQUENCE_INTERRUPT_POLICIES)[number];

/** v6.0：走位速度档位 */
export const MOVE_SPEEDS = ['walk', 'run', 'shuffle'] as const;
export type MoveSpeed = (typeof MOVE_SPEEDS)[number];

/** v6.0：镜头预设（自由运镜不在 v6.0 范围） */
export const CAMERA_PRESETS = ['wide', 'medium', 'close', 'over-shoulder', 'follow'] as const;
export type CameraPreset = (typeof CAMERA_PRESETS)[number];

/**
 * v6.17：解析镜头目标里的道具前缀。
 *
 * 返回 `prop:` 后的 id；非道具目标（actor/guest/裸 id）返回 null。
 * 空 id（`prop:`）返回空串，由调用方按未登记处理。
 */
export function cameraTargetProp(target?: string): string | null {
  if (!target) return null;
  const value = target.trim();
  if (!value.startsWith('prop:')) return null;
  return value.slice('prop:'.length).trim();
}

/**
 * v6.0 M5：cue 的角色绑定。
 *
 * `actor` 取值与 Scene.cast 同口径（`actor:<id>`）；缺省时由执行端按 cast 首位兜底，
 * 保证旧剧本（无 actor）零回归；单形象桌宠忽略该字段。
 */

export interface PoseCue {
  kind: 'pose';
  /** Preset id（见 presets.ts） */
  preset: string;
  fadeMs?: number;
  actor?: string;
}
export interface GestureCue {
  kind: 'gesture';
  gesture: ScriptGesture;
  /** 0..1，缺省 1 */
  intensity?: number;
  actor?: string;
}
export interface MotionCue {
  kind: 'motion';
  /** 动作 id（内置或 motion:<fileRef>） */
  motion: string;
  loop?: boolean;
  fadeMs?: number;
  /** v6.0：方向变体；缺省/缺向回退基础动作 */
  direction?: MotionDirection;
  actor?: string;
}
/** M0c：L3 分层行为（behaviors/ 注册表，如 behavior.lifted） */
export interface BehaviorCue {
  kind: 'behavior';
  behavior: string;
  actor?: string;
}
/** S3：手持道具（id 由 prop-manifest 白名单校验，挂哪只手由 manifest 决定） */
export interface PropCue {
  kind: 'prop';
  prop: string;
  action: ScriptPropAction;
  /** v6.0：give 的接收角色（actor:<id>） */
  target?: string;
  /** v6.0：place 的目标槽位（与 position 二选一） */
  slot?: string;
  /** v6.0：place 的舞台落点（米制） */
  position?: { x: number; z: number };
  /** v6.0：pair 表示两个道具需要同时出现（凳子 + 吉他） */
  pair?: { base: string; on: string };
  /** v6.0 M5：持有/使用该道具的角色 */
  actor?: string;
}

/** v6.8：场景组 cue（桌 + 笔记本 + 纸张等整组出现/收起） */
export interface SceneCue {
  kind: 'scene';
  /** scene-sets 注册表 id（scene.*） */
  scene: string;
  action: 'show' | 'hide';
  actor?: string;
}

/**
 * v6.11：表演缩放（body 轨，独占）。
 *
 * 舞台走布局缩放（演员盒 + CSS 过渡），桌宠走模型缩放（VrmSquash 基准）。
 * 数值相对演员基础尺寸；场景结束时默认回落到 1。
 */
export interface ScaleCue {
  kind: 'scale';
  /** 目标倍率（0.6–1.8） */
  to: number;
  /** 过渡毫秒，缺省 800；上限 5000 */
  durationMs?: number;
  ease?: 'linear' | 'ease-in-out';
  /** 本场结束时是否回落（缺省 true） */
  returnOnEnd?: boolean;
  actor?: string;
}

/** v6.0：动作段落中的单个步骤；同一步骤只能有一个身体通道 */
export interface SequenceStep {
  /** 相对 sequence 起点的毫秒，必须严格递增 */
  at: number;
  /** 本步骤持续/停顿毫秒；也是下一步可开始的时间下界 */
  wait?: number;
  motion?: string;
  pose?: string;
  gesture?: ScriptGesture;
  behavior?: string;
  /** v6.0：步骤内动作的方向变体 */
  direction?: MotionDirection;
  /** 0..1，配合 gesture */
  intensity?: number;
  fadeMs?: number;
}

/** v6.0：动作段落——把多个单发动作按时间轴串成一段可打断的表演 */
export interface SequenceCue {
  kind: 'sequence';
  steps: SequenceStep[];
  /** 段落总时长，不能早于最后一步的结束时间 */
  totalMs: number;
  interrupt?: SequenceInterruptPolicy;
  /** v6.0 M5：整段动作的执行角色 */
  actor?: string;
}

export type MoveDestination = { slot: string } | { x: number; z: number } | { near: string };
export type MoveFacing = 'camera' | { actor: string } | { angle: number };

/** v6.0：走位（仅 3D 小剧场；2D 舞台降级为忽略） */
export interface MoveCue {
  kind: 'move';
  /** v1 兼容：随机 / 居中 / 远离指针；与 to 二选一 */
  target?: 'random' | 'center' | 'away-from-pointer';
  /** v2：目标槽位 / 米制坐标 / 靠近某个角色或道具 */
  to?: MoveDestination;
  facing?: MoveFacing;
  durationMs?: number;
  speed?: MoveSpeed;
  /** v6.0 M5：走位角色 */
  actor?: string;
}

/** v6.0：镜头预设切换（自由运镜不在 v6.0 范围） */
export interface CameraCue {
  kind: 'camera';
  preset: CameraPreset;
  /**
   * 对准对象：actor:<id> 或 prop:<id>（道具按持有/落点席位特写，不逐像素追踪）；
   * close 镜头必填
   */
  target?: string;
  durationMs?: number;
}
export interface ExpressionCue {
  kind: 'expression';
  tag: ExpressionTag;
  /** 临时表情保留毫秒；0 = 常驻不自动恢复（对应旧 executor 的 setExpression） */
  holdMs?: number;
  actor?: string;
}
export interface LookCue {
  kind: 'look';
  target: ScriptLookTarget;
  /** 0..1，缺省 1 */
  weight?: number;
  holdMs?: number;
  actor?: string;
}
export interface LineCue {
  kind: 'line';
  /** 台词池 id（词条仍在 i18n） */
  pool: PetLinePoolId;
  /** 字幕留存毫秒 */
  ms?: number;
  /** v6.0 M5：发言角色 */
  actor?: string;
}
export interface SpeakCue {
  kind: 'speak';
  /** 指定文案（与 pool 二选一） */
  text?: string;
  pool?: PetLinePoolId;
  /** 是否经主窗 TTS 队列发声，缺省 true */
  tts?: boolean;
  actor?: string;
}
export interface WaitCue {
  kind: 'wait';
  ms: number;
}
export interface BranchCue {
  kind: 'branch';
  if: Condition;
  then: Cue[];
  else?: Cue[];
}
export interface SoundCue {
  kind: 'sound';
  sound: string;
  volume?: number;
}
export interface EffectCue {
  kind: 'effect';
  effect: string;
  params?: Record<string, number>;
}
export interface EmitCue {
  kind: 'emit';
  event: string;
  payload?: Record<string, string | number | boolean>;
}

export type Cue =
  | PoseCue
  | GestureCue
  | MotionCue
  | BehaviorCue
  | PropCue
  | SceneCue
  | ScaleCue
  | ExpressionCue
  | LookCue
  | LineCue
  | SpeakCue
  | WaitCue
  | BranchCue
  | SoundCue
  | EffectCue
  | MoveCue
  | EmitCue
  | SequenceCue
  | CameraCue;

/** M0 运行时是否忽略该 cue（忽略时记一条 warn，不中断整场） */
export function isM0IgnoredCue(cue: Cue): boolean {
  return (M0_IGNORED_CUE_KINDS as readonly string[]).includes(cue.kind);
}
