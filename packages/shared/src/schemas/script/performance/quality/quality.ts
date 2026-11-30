/**
 * v6.0 M5：生成剧本质量评测（纯函数）。
 *
 * 指标与 03 §5 对齐：合法率 / 动作多样性 / 道具成对 / 时长 / 主题去重。
 * 不联网、不读库；调用方传入场景队列即可，失败只体现在 issues，不抛错。
 */

import { sceneSchema, type Scene } from '../../scene';
import { compilePerformanceScore } from '../compile';
import type { ShowType } from '../../show';

export interface ShowQualityInput {
  scene: Scene;
  /** 主题指纹（来自剧情状态）；缺省不参与去重 */
  theme?: string;
}

export interface ShowQualityReport {
  total: number;
  valid: number;
  validRate: number;
  avgDurationMs: number;
  minDurationMs: number;
  maxDurationMs: number;
  distinctMotions: number;
  avgDistinctMotionsPerScene: number;
  maxMotionRepeat: number;
  propPairScenes: number;
  duplicateThemes: number;
  meets: {
    validity: boolean;
    diversity: boolean;
    duration: boolean;
    propPairs: boolean;
    dedupe: boolean;
  };
  issues: string[];
}

const DURATION_MIN_MS = 60_000;
const DURATION_MAX_MS = 180_000;
const MIN_MOTIONS: Readonly<Record<ShowType, number>> = {
  dialogue: 3,
  song: 4,
  dance: 8,
  skit: 3,
};

function motionIds(scene: Scene): string[] {
  const ids: string[] = [];
  for (const beat of scene.beats) {
    if (beat.cue.kind === 'motion') ids.push(beat.cue.motion);
    if (beat.cue.kind === 'sequence') {
      for (const step of beat.cue.steps) if (step.motion) ids.push(step.motion);
    }
  }
  return ids;
}

function repeatCount(ids: readonly string[]): number {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return Math.max(0, ...counts.values());
}

export function evaluateShowQuality(
  inputs: readonly ShowQualityInput[],
): ShowQualityReport {
  const total = inputs.length;
  const issues: string[] = [];
  let valid = 0;
  let durationSum = 0;
  let minDuration = Number.POSITIVE_INFINITY;
  let maxDuration = 0;
  let distinctTotal = 0;
  let distinctMotions = 0;
  let maxRepeat = 0;
  let propPairScenes = 0;
  const themes = new Map<string, number>();

  for (const { scene, theme } of inputs) {
    if (!sceneSchema.safeParse(scene).success) {
      issues.push(`${scene.id}: schema 校验失败`);
      continue;
    }
    valid += 1;
    const duration = compilePerformanceScore(scene).durationMs;
    durationSum += duration;
    minDuration = Math.min(minDuration, duration);
    maxDuration = Math.max(maxDuration, duration);
    const ids = motionIds(scene);
    const distinct = new Set(ids).size;
    distinctTotal += distinct;
    distinctMotions += distinct;
    maxRepeat = Math.max(maxRepeat, repeatCount(ids));
    if (scene.beats.some((beat) => beat.cue.kind === 'prop' && beat.cue.pair)) {
      propPairScenes += 1;
    }
    if (theme) themes.set(theme, (themes.get(theme) ?? 0) + 1);
  }

  const validRate = total === 0 ? 1 : valid / total;
  const avgDurationMs = valid === 0 ? 0 : durationSum / valid;
  const minDurationMs = valid === 0 ? 0 : minDuration;
  const duplicateThemes = [...themes.values()].reduce((sum, count) => sum + (count - 1), 0);

  const diversityOk = inputs.every(({ scene }) => {
    const ids = motionIds(scene);
    const distinct = new Set(ids).size;
    const threshold = MIN_MOTIONS[scene.showType ?? 'dialogue'] ?? 3;
    return distinct >= threshold && repeatCount(ids) <= 2;
  });
  if (!diversityOk) issues.push('存在动作不足或同一动作重复超过 2 次');

  const durationOk =
    valid > 0 && minDurationMs >= DURATION_MIN_MS && maxDuration <= DURATION_MAX_MS;
  if (!durationOk) issues.push(`时长需在 ${DURATION_MIN_MS}..${DURATION_MAX_MS}ms`);

  if (duplicateThemes > 0) issues.push(`最近主题重复 ${duplicateThemes} 次`);
  if (validRate < 1) issues.push(`合法率 ${(validRate * 100).toFixed(1)}%`);

  return {
    total,
    valid,
    validRate,
    avgDurationMs,
    minDurationMs,
    maxDurationMs: valid === 0 ? 0 : maxDuration,
    distinctMotions,
    avgDistinctMotionsPerScene: valid === 0 ? 0 : distinctTotal / valid,
    maxMotionRepeat: maxRepeat,
    propPairScenes,
    duplicateThemes,
    meets: {
      validity: validRate === 1,
      diversity: diversityOk,
      duration: durationOk,
      propPairs: true,
      dedupe: duplicateThemes === 0,
    },
    issues,
  };
}
