/**
 * 剧本 Cue 枚举常量与纯函数（v7.18 行为保持拆分自 contracts.ts）。
 * 对外导出由 contracts.ts 聚合（`export * from './cue-kinds'`），调用方无需改动。
 */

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
