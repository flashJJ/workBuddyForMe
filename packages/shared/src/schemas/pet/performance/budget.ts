/**
 * v6.3 M0：表演预算（纯函数，可测）。
 *
 * 只拦「一段 sequence 太长」；单条上限由 schema 兜住。
 * 动作真实时长由运行时/manifest 提供，缺省按保守常量估算。
 */

import type { PetPerformanceAction, PetPerformanceCommand, PetSequenceDirective } from './directives';
import {
  PET_PERFORMANCE_DEFAULT_MOTION_MS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_PERFORMANCE_SAY_MAX_DURATION_MS,
  PET_PERFORMANCE_SAY_MIN_DURATION_MS,
} from './constants';
import { CAMERA_RIG_DURATION_MS } from '../../script/performance/stage/camera-rig';
import { DEFAULT_MOVE_DURATION_MS } from '../../script/performance/stage/stage-space';

/** say 未给时长时按字数估算：中文约 120ms/字，夹在 1s–15s 之间 */
const SAY_MS_PER_CHAR = 120;
const POSE_HOLD_MS = 1_500;
const EXPRESSION_HOLD_MS = 1_000;
const PROP_TRANSITION_MS = 600;
/** 走近 + 转身 + 淡入的保守估算；实际完成由执行器回执，时间轴不会提前截断 pending */
const SEAT_SIT_MS = 10_000;
const SEAT_STAND_MS = 1_500;

export interface PerformanceBudgetOptions {
  /** 动作 id → 时长（毫秒）；缺省按 PET_PERFORMANCE_DEFAULT_MOTION_MS */
  motionMs?: (id: string) => number | undefined;
  /** 覆盖单段 sequence 上限（dev/测试用） */
  maxSequenceMs?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 单步动作的估算时长（毫秒）；只用于预算，不代表真实结束时刻 */
export function estimatePerformanceActionMs(
  action: PetPerformanceAction,
  options: PerformanceBudgetOptions = {},
): number {
  switch (action.kind) {
    case 'say':
      return (
        action.durationMs ??
        clamp(
          action.text.length * SAY_MS_PER_CHAR,
          PET_PERFORMANCE_SAY_MIN_DURATION_MS,
          PET_PERFORMANCE_SAY_MAX_DURATION_MS,
        )
      );
    case 'expression':
      return action.holdMs ?? EXPRESSION_HOLD_MS;
    case 'motion': {
      const explicit = options.motionMs?.(action.id);
      return explicit !== undefined && explicit > 0 ? explicit : PET_PERFORMANCE_DEFAULT_MOTION_MS;
    }
    case 'pose':
      return action.holdMs ?? POSE_HOLD_MS;
    case 'prop':
      if (action.action === 'sit') return SEAT_SIT_MS;
      if (action.action === 'stand') return SEAT_STAND_MS;
      return PROP_TRANSITION_MS;
    case 'move':
      return action.durationMs ?? DEFAULT_MOVE_DURATION_MS;
    case 'camera':
      return action.durationMs ?? CAMERA_RIG_DURATION_MS;
    case 'lighting':
      return CAMERA_RIG_DURATION_MS;
  }
}

/** sequence 实际/估算总时长：显式 totalMs 优先 */
export function sequenceDirectiveDurationMs(
  sequence: PetSequenceDirective,
  options: PerformanceBudgetOptions = {},
): number {
  if (sequence.totalMs !== undefined) return sequence.totalMs;
  let end = 0;
  for (const item of sequence.items) {
    end = Math.max(end, item.atMs + estimatePerformanceActionMs(item.directive, options));
  }
  return end;
}

export interface PerformanceBudgetViolation {
  reason: 'budget_exceeded';
  detail: string;
}

/** 预算检查：返回 null 表示放行 */
export function checkPerformanceBudget(
  command: PetPerformanceCommand,
  options: PerformanceBudgetOptions = {},
): PerformanceBudgetViolation | null {
  if (command.kind !== 'sequence') return null;
  const max = options.maxSequenceMs ?? PET_PERFORMANCE_MAX_SEQUENCE_MS;
  const duration = sequenceDirectiveDurationMs(command, options);
  return duration > max
    ? { reason: 'budget_exceeded', detail: `sequence ${duration}ms 超过上限 ${max}ms` }
    : null;
}
