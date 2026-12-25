/**
 * v6.16 M2：演出编排评分（纯函数）。
 *
 * 回答「这场戏排得好不好」：时长、台词量、镜头、多幕、客串利用率与降级率。
 * 低分由生成侧整条拒绝，或把多幕降级为单幕；只读聚合，不抛错。
 */

import type { Cue } from '../../cues';
import type { Scene } from '../../scene';
import { compilePerformanceScore } from '../compile';
import { clamp } from '../../../../utils';

export const STAGING_SCORE_LIMITS = {
  /** 低于该分整条拒绝 */
  rejectBelow: 55,
  /** 低于该分且有多幕时降级为单幕 */
  singleActBelow: 70,
} as const;

export interface StagingMeets {
  duration: boolean;
  lines: boolean;
  camera: boolean;
  guests: boolean;
  degrade: boolean;
  acts: boolean;
}

export interface StagingScore {
  /** 0–100；越高越适合直接上台 */
  score: number;
  durationMs: number;
  lines: number;
  cues: number;
  cameraSwitches: number;
  acts: number;
  guests: number;
  guestCues: number;
  /** 演出谱中被忽略/降级的 cue 占比（0–1） */
  degradeRate: number;
  meets: StagingMeets;
  issues: string[];
}

function visitCue(
  cue: Cue,
  counts: { total: number; lines: number; guestCues: number },
): void {
  counts.total += 1;
  if (cue.kind === 'line' || cue.kind === 'speak') counts.lines += 1;
  const actor = (cue as { actor?: string }).actor;
  if (actor?.startsWith('guest:')) counts.guestCues += 1;
  if (cue.kind === 'branch') {
    for (const child of cue.then) visitCue(child, counts);
    for (const child of cue.else ?? []) visitCue(child, counts);
  }
}

/** 演出编排分：四舍五入后钳到 0–100 */
function clampScore(value: number): number {
  return clamp(Math.round(value), 0, 100);
}

export function scoreShowStaging(scene: Scene): StagingScore {
  const counts = { total: 0, lines: 0, guestCues: 0 };
  for (const beat of scene.beats) visitCue(beat.cue, counts);
  const compiled = compilePerformanceScore(scene);
  const durationMs = compiled.durationMs;
  const cameraSwitches = scene.director?.camera?.length ?? 0;
  const acts = scene.acts?.length ?? 0;
  const guests = scene.guests?.length ?? 0;
  const degradeRate = counts.total === 0 ? 0 : compiled.ignored.length / counts.total;
  const issues: string[] = [];
  let score = 100;

  const duration = durationMs >= 60_000 && durationMs <= 180_000;
  if (!duration) {
    score -= 20;
    issues.push(`duration:${durationMs}`);
  }

  const lines = counts.lines >= 3;
  if (!lines) {
    score -= counts.lines === 0 ? 40 : 20;
    issues.push(`lines:${counts.lines}`);
  }

  const camera = cameraSwitches >= 2 && cameraSwitches <= 5;
  if (cameraSwitches === 0) {
    score -= 10;
    issues.push('camera:none');
  } else if (cameraSwitches === 1) {
    score -= 5;
    issues.push('camera:single');
  } else if (cameraSwitches > 5) {
    score -= 5;
    issues.push(`camera:dense:${cameraSwitches}`);
  }

  const guestUse = guests === 0 || counts.guestCues > 0;
  if (!guestUse) {
    score -= 15;
    issues.push(`guest:idle:${guests}`);
  }

  const degrade = degradeRate === 0;
  if (degradeRate > 0.2) score -= 20;
  else if (degradeRate > 0) score -= 10;
  if (!degrade) issues.push(`degrade:${Math.round(degradeRate * 100)}%`);

  return {
    score: clampScore(score),
    durationMs,
    lines: counts.lines,
    cues: counts.total,
    cameraSwitches,
    acts,
    guests,
    guestCues: counts.guestCues,
    degradeRate,
    meets: {
      duration,
      lines,
      camera,
      guests: guestUse,
      degrade,
      acts: acts === 0 || (acts >= 2 && acts <= 3),
    },
    issues,
  };
}

/** 低分降级：去掉多幕（保留 beats/导演轨道），变回单幕 */
export function stripSceneActs(scene: Scene): Scene {
  if (!scene.acts) return scene;
  return { ...scene, acts: undefined };
}
