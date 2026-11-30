/**
 * v6.0 M5：剧本 cue → 舞台动作/台词映射（纯函数）。
 *
 * 舞台的站姿/腕轨有固定层，已知全身动作会互相覆盖；这里保留头部安全集，
 * M4 新增表演动作按白名单放行，其余动作退化为不执行并计入降级数。
 */

import type { Cue, ScriptGesture } from '@wbfm/shared/schemas';
import type { StageMotionCue } from '../theater/stage-motion-cue';
import { STAGE_SAFE_BEHAVIORS, STAGE_SAFE_MOTIONS } from '../theater/stage-motion-adapter';

/** M5 演出动作：上半身为主，需真机验收后再收紧/放宽 */
export const SCRIPT_STAGE_MOTIONS: readonly string[] = [
  ...STAGE_SAFE_MOTIONS,
  'motion.clap',
  'motion.palm-up',
  'motion.point',
  'motion.point-left',
  'motion.point-front',
  'motion.salute',
  'motion.think',
  'motion.cover-mouth',
  'motion.offer-hand',
  'motion.tidy-hem',
  'motion.watch',
  'motion.nod-slow',
  'motion.head-tilt-curious',
  'motion.wave-left',
  // v6.1：song 模板的高频动作；已登记手臂意图与 golden，放行后降级数归零
  'motion.shy',
];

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
}

function motionResolution(id: string, fadeMs?: number): ScriptMotionResolution {
  if (SCRIPT_STAGE_MOTIONS.includes(id)) {
    return { cue: { kind: 'motion', id, fadeMs: fadeMs ?? 160 }, degraded: null };
  }
  return { cue: null, degraded: id };
}

/** 身体 cue → 舞台动作；pose 没有直接对应，返回降级 */
export function resolveScriptMotion(cue: Cue): ScriptMotionResolution {
  switch (cue.kind) {
    case 'gesture':
      return motionResolution(GESTURE_MOTION[cue.gesture]);
    case 'motion':
      return motionResolution(cue.motion, cue.fadeMs);
    case 'behavior':
      return STAGE_SAFE_BEHAVIORS.includes(cue.behavior)
        ? { cue: { kind: 'behavior', id: cue.behavior }, degraded: null }
        : { cue: null, degraded: cue.behavior };
    case 'pose':
      return { cue: null, degraded: cue.preset };
    default:
      return { cue: null, degraded: null };
  }
}

/** 台词 cue 的文本来源：speak.text 优先，其次按台词池取一条 */
export function speechText(cue: Cue): string | null {
  if (cue.kind === 'speak') return cue.text?.trim() || null;
  return null;
}
