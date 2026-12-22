/**
 * v6.16 M0：导演轨道契约（镜头 / 缩放 / 音乐 / 节奏）。
 *
 * AI 只声明「什么时候推近、什么时候换曲」，由导演轨道编译成既有
 * camera / scale / sound cue：执行端零改动，camera-plan 与会话仲裁原样生效。
 */

import { z } from 'zod';
import { CAMERA_PRESETS } from '../cues';
import { CAMERA_MAX_SWITCHES_PER_SCENE, CAMERA_MIN_DWELL_MS } from '../performance/stage/camera-plan';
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
