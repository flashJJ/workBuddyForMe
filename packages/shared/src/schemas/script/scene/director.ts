/**
 * v6.16 M0：导演轨道契约（镜头 / 缩放 / 音乐 / 节奏）。
 *
 * AI 只声明「什么时候推近、什么时候换曲」，由导演轨道编译成既有
 * camera / scale / sound cue：执行端零改动，camera-plan 与会话仲裁原样生效。
 */

import { z } from 'zod';
import { CAMERA_PRESETS, type Cue } from '../cues';
import { isCueAllowedForShowType } from '../performance/content/show-cues';
import type { ShowType } from '../show';
import {
  CameraPlan,
  CAMERA_MAX_SWITCHES_PER_SCENE,
  CAMERA_MIN_DWELL_MS,
} from '../performance/stage/camera-plan';
import { BEAT_MAX_MS } from './limits';

export const DIRECTOR_TEMPOS = ['calm', 'normal', 'lively'] as const;
export type DirectorTempo = (typeof DIRECTOR_TEMPOS)[number];

/** 每轨步数上限（镜头与 camera-plan 的切换上限一致） */
export const DIRECTOR_MAX_CAMERA_STEPS = CAMERA_MAX_SWITCHES_PER_SCENE;
export const DIRECTOR_MAX_SCALE_STEPS = 8;
export const DIRECTOR_MAX_AUDIO_STEPS = 8;

/** calm 演出镜头更稳：最短停留翻倍（不能低于 camera-plan 默认） */
export function directorMinDwellMs(tempo: DirectorTempo = 'normal'): number {
  return tempo === 'calm' ? CAMERA_MIN_DWELL_MS * 2 : CAMERA_MIN_DWELL_MS;
}

/** 导演缩放/时长的 schema 边界 */
export const DIRECTOR_SCALE_LIMITS = {
  min: 0.6,
  max: 1.8,
  minDurationMs: 0,
  maxDurationMs: 5000,
} as const;

/** 生成提示词推荐的缩放/时长区间（比 schema 更保守） */
export const DIRECTOR_PROMPT_SCALE = {
  min: 0.8,
  max: 1.4,
  minDurationMs: 600,
  maxDurationMs: 2000,
} as const;

const atSchema = z.number().int().min(0).max(BEAT_MAX_MS);

const directorCameraStepSchema = z.object({
  at: atSchema,
  preset: z.enum(CAMERA_PRESETS),
  /**
   * 对准对象：actor:<id> 或 prop:<id>（道具按持有/落点席位特写）；
   * close 必填（与 cue 口径一致）
   */
  target: z.string().trim().min(1).max(80).optional(),
});
export type DirectorCameraStep = z.infer<typeof directorCameraStepSchema>;

const directorScaleStepSchema = z.object({
  at: atSchema,
  actor: z.string().trim().min(1).max(80),
  to: z.number().min(DIRECTOR_SCALE_LIMITS.min).max(DIRECTOR_SCALE_LIMITS.max),
  durationMs: z
    .number()
    .int()
    .min(DIRECTOR_SCALE_LIMITS.minDurationMs)
    .max(DIRECTOR_SCALE_LIMITS.maxDurationMs)
    .optional(),
});
export type DirectorScaleStep = z.infer<typeof directorScaleStepSchema>;

const directorAudioStepSchema = z.object({
  at: atSchema,
  sound: z.string().trim().min(1).max(80),
  volume: z.number().min(0).max(1).optional(),
});
export type DirectorAudioStep = z.infer<typeof directorAudioStepSchema>;

function checkAscending<T extends { at: number }>(
  steps: readonly T[],
  path: readonly (string | number)[],
  label: string,
  ctx: z.RefinementCtx,
): void {
  steps.forEach((step, index) => {
    const previous = steps[index - 1]?.at ?? -1;
    if (step.at < previous) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...path, index, 'at'],
        message: `${label} 需按 at 升序`,
      });
    }
  });
}

export const sceneDirectorSchema = z
  .object({
    tempo: z.enum(DIRECTOR_TEMPOS).optional(),
    camera: z.array(directorCameraStepSchema).max(DIRECTOR_MAX_CAMERA_STEPS).optional(),
    scale: z.array(directorScaleStepSchema).max(DIRECTOR_MAX_SCALE_STEPS).optional(),
    audio: z.array(directorAudioStepSchema).max(DIRECTOR_MAX_AUDIO_STEPS).optional(),
  })
  .superRefine((director, ctx) => {
    if (director.camera) {
      checkAscending(director.camera, ['camera'], 'director.camera', ctx);
      director.camera.forEach((step, index) => {
        if (step.preset === 'close' && !step.target) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['camera', index, 'target'],
            message: 'close 镜头需要 target',
          });
        }
      });
    }
    if (director.scale) checkAscending(director.scale, ['scale'], 'director.scale', ctx);
    if (director.audio) checkAscending(director.audio, ['audio'], 'director.audio', ctx);
  });
export type SceneDirector = z.infer<typeof sceneDirectorSchema>;

export type DirectorTrack = 'camera' | 'scale' | 'audio';

export interface DirectorPlanIssue {
  track: DirectorTrack;
  index: number;
  reason: string;
}

export interface DirectorPlanOptions {
  /** 场景 cast；缺省时不校验 target/actor 归属 */
  cast?: readonly string[];
  /** 场景未声明 tempo 时的缺省节奏 */
  tempo?: DirectorTempo;
  /** 演出类型：audio 只对 song/skit 开放（与演出谱门禁一致） */
  showType?: ShowType;
}

function castHas(cast: ReadonlySet<string>, ref: string): boolean {
  if (cast.has(ref)) return true;
  return cast.has(ref.startsWith('actor:') ? ref : `actor:${ref}`);
}

/** 统一导演约束：升序、步数上限、镜头停留/切换、close 目标、cast 归属、缩放与音量 */
export function validateDirectorPlan(
  director: SceneDirector | undefined,
  options: DirectorPlanOptions = {},
): DirectorPlanIssue[] {
  if (!director) return [];
  const issues: DirectorPlanIssue[] = [];
  const cast = new Set(options.cast ?? []);
  const tempo = director.tempo ?? options.tempo ?? 'normal';
  const plan = new CameraPlan(
    CAMERA_MAX_SWITCHES_PER_SCENE,
    directorMinDwellMs(tempo),
  );

  const checkOrder = (steps: readonly { at: number }[], track: DirectorTrack): void => {
    steps.forEach((step, index) => {
      const previous = steps[index - 1]?.at ?? -1;
      if (step.at < previous) issues.push({ track, index, reason: 'at:not-ascending' });
    });
  };

  const camera = director.camera ?? [];
  if (camera.length > DIRECTOR_MAX_CAMERA_STEPS) {
    issues.push({ track: 'camera', index: DIRECTOR_MAX_CAMERA_STEPS, reason: 'max-steps' });
  }
  checkOrder(camera, 'camera');
  camera.forEach((step, index) => {
    if (step.preset === 'close' && !step.target) {
      issues.push({ track: 'camera', index, reason: 'close:target-required' });
    }
    if (step.target?.startsWith('actor:') && cast.size > 0 && !castHas(cast, step.target)) {
      issues.push({ track: 'camera', index, reason: `target:unknown:${step.target}` });
    }
    const result = plan.request(step.at);
    if (!result.ok) issues.push({ track: 'camera', index, reason: result.reason });
  });

  const scale = director.scale ?? [];
  if (scale.length > DIRECTOR_MAX_SCALE_STEPS) {
    issues.push({ track: 'scale', index: DIRECTOR_MAX_SCALE_STEPS, reason: 'max-steps' });
  }
  checkOrder(scale, 'scale');
  scale.forEach((step, index) => {
    if (cast.size > 0 && !castHas(cast, step.actor)) {
      issues.push({ track: 'scale', index, reason: `actor:unknown:${step.actor}` });
    }
    if (step.to < DIRECTOR_SCALE_LIMITS.min || step.to > DIRECTOR_SCALE_LIMITS.max) {
      issues.push({ track: 'scale', index, reason: `to:out-of-range:${step.to}` });
    }
  });

  const audio = director.audio ?? [];
  if (audio.length > DIRECTOR_MAX_AUDIO_STEPS) {
    issues.push({ track: 'audio', index: DIRECTOR_MAX_AUDIO_STEPS, reason: 'max-steps' });
  }
  checkOrder(audio, 'audio');
  audio.forEach((step, index) => {
    if (!step.sound.trim()) issues.push({ track: 'audio', index, reason: 'sound:required' });
    if (step.volume !== undefined && (step.volume < 0 || step.volume > 1)) {
      issues.push({ track: 'audio', index, reason: `volume:out-of-range:${step.volume}` });
    }
  });
  if (
    options.showType !== undefined &&
    audio.length > 0 &&
    !isCueAllowedForShowType('sound', options.showType)
  ) {
    issues.push({ track: 'audio', index: 0, reason: `show-type:${options.showType}` });
  }

  return issues;
}

export interface DirectorCue {
  at: number;
  cue: Cue;
}

const TRACK_ORDER: Record<Cue['kind'], number> = {
  pose: 9,
  gesture: 9,
  motion: 9,
  behavior: 9,
  sequence: 9,
  scale: 1,
  expression: 9,
  look: 9,
  line: 9,
  speak: 9,
  wait: 9,
  branch: 9,
  camera: 0,
  sound: 2,
  effect: 9,
  emit: 9,
  move: 9,
  prop: 9,
  scene: 9,
};

/** 导演轨道 → 既有 cue（同一时刻按 camera → scale → sound 顺序） */
export function directorCues(director: SceneDirector | undefined): DirectorCue[] {
  if (!director) return [];
  const out: DirectorCue[] = [];
  for (const step of director.camera ?? []) {
    out.push({
      at: step.at,
      cue: {
        kind: 'camera',
        preset: step.preset,
        ...(step.target ? { target: step.target } : {}),
      },
    });
  }
  for (const step of director.scale ?? []) {
    out.push({
      at: step.at,
      cue: {
        kind: 'scale',
        actor: step.actor,
        to: step.to,
        ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
      },
    });
  }
  for (const step of director.audio ?? []) {
    out.push({
      at: step.at,
      cue: {
        kind: 'sound',
        sound: step.sound,
        ...(step.volume !== undefined ? { volume: step.volume } : {}),
      },
    });
  }
  return out.sort((a, b) => a.at - b.at || TRACK_ORDER[a.cue.kind] - TRACK_ORDER[b.cue.kind]);
}
