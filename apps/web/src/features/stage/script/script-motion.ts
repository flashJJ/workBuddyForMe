/**
 * v6.0 M5：剧本 cue → 舞台动作/台词映射（纯函数）。
 *
 * 舞台的站姿/腕轨有固定层，已知全身动作会互相覆盖；这里保留头部安全集，
 * M4 新增表演动作按白名单放行，其余动作退化为不执行并计入降级数。
 */

import {
  SCRIPT_STAGE_MOTIONS,
  STAGE_SAFE_BEHAVIORS,
  type Cue,
  type MotionDirection,
  type ScriptGesture,
} from '@wbfm/shared/schemas';
import { parseScriptMotionReference } from '@/features/avatar';
import type { StageMotionCue } from '../theater/stage-motion-cue';

/** 被舞台拒绝的 cue 类型（降级清单按它分组） */
export type DegradedCueKind = 'motion' | 'behavior' | 'pose' | 'scene' | 'actor' | 'prop' | 'guest';

export interface StageDegradedCue {
  kind: DegradedCueKind;
  /** 被拒绝的 motion/behavior/pose id */
  id: string;
  /** 同一 id 在整场出现次数（去重后展示） */
  count: number;
}

/** v6.6：统计场景台词条数（含 branch 递归），用于播放进度 */
export function countSceneLines(cues: readonly Cue[]): number {
  let total = 0;
  for (const cue of cues) {
    if (cue.kind === 'line' || cue.kind === 'speak') total += 1;
    if (cue.kind === 'branch') {
      total += countSceneLines(cue.then);
      total += countSceneLines(cue.else ?? []);
    }
  }
  return total;
}

/** M5 演出动作：上半身为主；唯一来源见 shared `SCRIPT_STAGE_MOTIONS`（B-119） */

const GESTURE_MOTION: Readonly<Record<ScriptGesture, string>> = {
  nod: 'motion.nod',
  tilt: 'motion.tilt',
  glanceLeft: 'motion.glance',
  glanceRight: 'motion.glance',
};

export interface ScriptMotionResolution {
  cue: StageMotionCue | null;
  /** 非空表示该动作未上台，计入降级 */
  degraded: string | null;
  /** 降级 cue 的类型；degraded 非空时必定有值 */
  degradedKind: DegradedCueKind | null;
}

function motionResolution(
  id: string,
  fadeMs?: number,
  direction?: MotionDirection,
): ScriptMotionResolution {
  if (SCRIPT_STAGE_MOTIONS.includes(id)) {
    return {
      cue: { kind: 'motion', id, fadeMs: fadeMs ?? 160, ...(direction ? { direction } : {}) },
      degraded: null, degradedKind: null,
    };
  }
  return { cue: null, degraded: id, degradedKind: 'motion' };
}

/** 身体 cue → 舞台动作；pose 没有直接对应，返回降级 */
export function resolveScriptMotion(cue: Cue): ScriptMotionResolution {
  switch (cue.kind) {
    case 'gesture':
      return motionResolution(GESTURE_MOTION[cue.gesture]);
    case 'motion': {
      const reference = parseScriptMotionReference(cue.motion);
      if (reference?.kind === 'vrma') {
        return {
          cue: {
            kind: 'vrma', id: reference.id, fadeMs: cue.fadeMs,
            ...(cue.loop !== undefined ? { loop: cue.loop } : {}),
            ...(cue.direction ? { direction: cue.direction } : {}),
          },
          degraded: null, degradedKind: null,
        };
      }
      return motionResolution(
        reference?.kind === 'procedural' ? reference.id : cue.motion,
        cue.fadeMs,
        cue.direction,
      );
    }
    case 'behavior':
      return STAGE_SAFE_BEHAVIORS.includes(cue.behavior)
        ? { cue: { kind: 'behavior', id: cue.behavior }, degraded: null, degradedKind: null }
        : { cue: null, degraded: cue.behavior, degradedKind: 'behavior' };
    case 'pose':
      return { cue: null, degraded: cue.preset, degradedKind: 'pose' };
    default:
      return { cue: null, degraded: null, degradedKind: null };
  }
}

/**
 * 降级清单累加：同 kind + id 只保留一条并计数，保持出现顺序。
 * 返回新数组，便于 React 状态更新；无变化时返回原数组引用。
 */
export function mergeDegradedCue(
  list: readonly StageDegradedCue[],
  kind: DegradedCueKind,
  id: string,
): readonly StageDegradedCue[] {
  const index = list.findIndex((item) => item.kind === kind && item.id === id);
  if (index < 0) return [...list, { kind, id, count: 1 }];
  const next = list.slice();
  const current = next[index]!;
  next[index] = { ...current, count: current.count + 1 };
  return next;
}

/** 台词 cue 的文本来源：speak.text 优先，其次按台词池取一条 */
export function speechText(cue: Cue): string | null {
  if (cue.kind === 'speak') return cue.text?.trim() || null;
  return null;
}

/** v6.13 M2：未知演员按客串/常驻分桶，面板文案不同 */
export function degradedKindForActor(actor?: string): DegradedCueKind {
  return (actor ?? '').replace(/^actor:/, '').startsWith('guest:') ? 'guest' : 'actor';
}

/** v6.13 M2：会话降级条目 reason → 舞台降级条（`prop:<id>` / `actor:<id>` / `guest:<id>`） */
export function mergeDegradedReason(
  list: readonly StageDegradedCue[],
  reason: string,
): readonly StageDegradedCue[] {
  const [head, ...rest] = reason.split(':');
  const kind = head ?? 'unknown';
  return mergeDegradedCue(list, kind as DegradedCueKind, rest.join(':') || kind);
}
