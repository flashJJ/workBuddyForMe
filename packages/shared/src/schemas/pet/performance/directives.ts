/**
 * v6.3 M0：10 类表演指令（zod，`.strict()`）。
 *
 * 指令只描述「让她做什么」，不持有执行状态。sequence 内只允许单步动作，
 * 不允许再嵌套场戏/sequence，避免预算口径分叉。
 */

import { z } from 'zod';
import { EXPRESSION_TAGS } from '../../emotion/expression';
import {
  CAMERA_PRESETS,
  SCRIPT_PROP_ACTIONS,
  SEQUENCE_INTERRUPT_POLICIES,
} from '../../script/cues/contracts';
import { MOTION_REFERENCE_MAX } from '../../media/motion-asset';
import { beatsSchema } from '../../script/scene';
import { STAGE_LIGHTING_PRESETS, stagePositionSchema } from '../../script/show';
import {
  PET_PERFORMANCE_MAX_SEQUENCE_ITEMS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_PERFORMANCE_SAY_MAX_CHARS,
  PET_PERFORMANCE_SAY_MAX_DURATION_MS,
  PET_PERFORMANCE_SAY_MIN_DURATION_MS,
} from './constants';

const idSchema = z.string().trim().min(1).max(80);
const motionIdSchema = z.string().trim().min(1).max(MOTION_REFERENCE_MAX);
const holdMsSchema = z.number().int().min(0).max(PET_PERFORMANCE_MAX_SEQUENCE_MS);

const sayDirectiveSchema = z
  .object({
    kind: z.literal('say'),
    text: z.string().min(1).max(PET_PERFORMANCE_SAY_MAX_CHARS),
    durationMs: z
      .number()
      .int()
      .min(PET_PERFORMANCE_SAY_MIN_DURATION_MS)
      .max(PET_PERFORMANCE_SAY_MAX_DURATION_MS)
      .optional(),
    expression: z.enum(EXPRESSION_TAGS).optional(),
    /** 是否经 TTS 朗读；缺省只上屏 */
    tts: z.boolean().optional(),
  })
  .strict();

const expressionDirectiveSchema = z
  .object({
    kind: z.literal('expression'),
    tag: z.enum(EXPRESSION_TAGS),
    /** 0..1，渲染端自行映射表情强度 */
    intensity: z.number().min(0).max(1).optional(),
    holdMs: holdMsSchema.optional(),
  })
  .strict();

const motionDirectiveSchema = z
  .object({
    kind: z.literal('motion'),
    id: motionIdSchema,
    fadeMs: z.number().int().min(0).max(2_000).optional(),
    loop: z.boolean().optional(),
  })
  .strict();

const poseDirectiveSchema = z
  .object({
    kind: z.literal('pose'),
    id: idSchema,
    holdMs: holdMsSchema.optional(),
  })
  .strict();

const propDirectiveSchema = z
  .object({
    kind: z.literal('prop'),
    prop: idSchema,
    action: z.enum(SCRIPT_PROP_ACTIONS),
    hand: z.enum(['left', 'right', 'both']).optional(),
    /** 落点槽位（与 position 二选一） */
    slot: idSchema.optional(),
    /** 落点米制坐标 */
    position: stagePositionSchema.optional(),
  })
  .strict();

export const petMoveDestinationSchema = z.union([
  z.object({ slot: idSchema }).strict(),
  z.object({ near: idSchema }).strict(),
  z.object({ x: z.number().min(-5).max(5), z: z.number().min(-5).max(5) }).strict(),
]);

export const petMoveFacingSchema = z.union([
  z.literal('camera'),
  z.object({ angle: z.number().min(-Math.PI).max(Math.PI) }).strict(),
]);

const moveDirectiveSchema = z
  .object({
    kind: z.literal('move'),
    to: petMoveDestinationSchema,
    facing: petMoveFacingSchema.optional(),
    durationMs: holdMsSchema.optional(),
  })
  .strict();

const cameraDirectiveSchema = z
  .object({
    kind: z.literal('camera'),
    preset: z.enum(CAMERA_PRESETS),
    /** 对准对象：actor:<id> 或 prop:<id> */
    target: idSchema.optional(),
    durationMs: z.number().int().min(100).max(5_000).optional(),
  })
  .strict();

const lightingDirectiveSchema = z
  .object({
    kind: z.literal('lighting'),
    preset: z.enum(STAGE_LIGHTING_PRESETS),
  })
  .strict();

/** 场戏：引用内置/已生成场戏，或直接内联 beats（复用现有 Scene 契约） */
export const petSceneDirectiveSchema = z.union([
  z.object({ kind: z.literal('scene'), sceneId: idSchema }).strict(),
  z.object({ kind: z.literal('scene'), beats: beatsSchema }).strict(),
]);

/** 单步动作：sequence 内只允许这 8 类 */
const ACTION_DIRECTIVES = [
  sayDirectiveSchema,
  expressionDirectiveSchema,
  motionDirectiveSchema,
  poseDirectiveSchema,
  propDirectiveSchema,
  moveDirectiveSchema,
  cameraDirectiveSchema,
  lightingDirectiveSchema,
] as const;

export const petPerformanceActionSchema = z.union(ACTION_DIRECTIVES);
export type PetPerformanceAction = z.infer<typeof petPerformanceActionSchema>;

export const petPerformanceDirectiveSchema = z.union([
  ...ACTION_DIRECTIVES,
  petSceneDirectiveSchema,
]);
export type PetPerformanceDirective = z.infer<typeof petPerformanceDirectiveSchema>;

export const petSequenceStepSchema = z
  .object({
    /** 相对 sequence 起点的毫秒，严格递增 */
    atMs: z.number().int().min(0).max(PET_PERFORMANCE_MAX_SEQUENCE_MS),
    directive: petPerformanceActionSchema,
  })
  .strict();
export type PetSequenceStep = z.infer<typeof petSequenceStepSchema>;

export const petSequenceDirectiveSchema = z
  .object({
    kind: z.literal('sequence'),
    items: z.array(petSequenceStepSchema).min(1).max(PET_PERFORMANCE_MAX_SEQUENCE_ITEMS),
    /** 段总时长；缺省按 atMs + 动作估算 */
    totalMs: z.number().int().min(0).max(PET_PERFORMANCE_MAX_SEQUENCE_MS).optional(),
    interrupt: z.enum(SEQUENCE_INTERRUPT_POLICIES).optional(),
  })
  .strict()
  .superRefine((sequence, ctx) => {
    let previous = -1;
    sequence.items.forEach((item, index) => {
      if (item.atMs <= previous) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['items', index, 'atMs'],
          message: 'atMs 需严格递增',
        });
      }
      previous = item.atMs;
    });
    const last = sequence.items[sequence.items.length - 1]?.atMs ?? 0;
    if (sequence.totalMs !== undefined && sequence.totalMs < last) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['totalMs'],
        message: 'totalMs 不能早于最后一步',
      });
    }
  });
export type PetSequenceDirective = z.infer<typeof petSequenceDirectiveSchema>;

export const petPerformanceCommandSchema = z.union([
  ...ACTION_DIRECTIVES,
  petSceneDirectiveSchema,
  petSequenceDirectiveSchema,
]);
export type PetPerformanceCommand = z.infer<typeof petPerformanceCommandSchema>;
