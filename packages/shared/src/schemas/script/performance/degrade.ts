/**
 * v6.0 M0：后端降级规则（Live2D / 2D 舞台 / 无形象）。
 *
 * 原则：新能力只对 VRM 3D 小剧场生效；其他后端遇到新 cue 时
 * 「忽略或降级为单动作」，不抛错、不中断演出（见 02 §6）。
 */

import type { Cue, SequenceCue } from '../cues';

export const PERFORMANCE_BACKENDS = ['vrm', 'stage2d', 'live2d', 'none'] as const;
export type PerformanceBackend = (typeof PERFORMANCE_BACKENDS)[number];

/** Live2D 只执行静态/轻量通道；motion、走位、镜头、道具交互一律降级 */
export const LIVE2D_SUPPORTED_CUE_KINDS: ReadonlySet<string> = new Set([
  'pose',
  'gesture',
  'expression',
  'look',
  'line',
  'speak',
  'wait',
  'branch',
]);

/** 2D 槽位舞台忽略空间能力，保留原有站位 */
export const STAGE2D_IGNORED_CUE_KINDS: ReadonlySet<string> = new Set(['move', 'camera']);

export interface DegradeResult {
  /** null = 忽略该 cue */
  cue: Cue | null;
  /** 非空时说明忽略/降级原因（进演出谱 ignored） */
  reason: string | null;
}

/** Live2D 的 sequence 降级：取第一个姿势/手势步骤，忽略 motion/behavior */
function firstLive2dStep(cue: SequenceCue): Cue | null {
  for (const step of cue.steps) {
    if (step.pose) return { kind: 'pose', preset: step.pose, fadeMs: step.fadeMs };
    if (step.gesture) {
      return { kind: 'gesture', gesture: step.gesture, intensity: step.intensity };
    }
  }
  return null;
}

export function degradeCue(cue: Cue, backend: PerformanceBackend): DegradeResult {
  if (backend === 'vrm') return { cue, reason: null };
  if (backend === 'none') return { cue: null, reason: '没有可用的形象后端' };
  if (backend === 'live2d') {
    if (LIVE2D_SUPPORTED_CUE_KINDS.has(cue.kind)) return { cue, reason: null };
    if (cue.kind === 'sequence') {
      const single = firstLive2dStep(cue);
      return single
        ? { cue: single, reason: 'sequence 降级为首个姿势/手势' }
        : { cue: null, reason: 'sequence 没有 Live2D 可执行的步骤' };
    }
    return { cue: null, reason: `Live2D 不支持 ${cue.kind}` };
  }
  if (STAGE2D_IGNORED_CUE_KINDS.has(cue.kind)) {
    return { cue: null, reason: `2D 舞台忽略 ${cue.kind}` };
  }
  return { cue, reason: null };
}

/** 该后端是否能表现这个 cue（降级后仍算支持） */
export function isCueSupported(cue: Cue, backend: PerformanceBackend): boolean {
  return degradeCue(cue, backend).cue !== null;
}
