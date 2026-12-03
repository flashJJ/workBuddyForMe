/**
 * v3.0 剧本引擎：Cue zod 校验（含 v6.0 M0 新增 cue）。
 *
 * 只做形状与跨字段约束：branch 递归、move 二选一、sequence 步骤时序、
 * 道具交互的目标与成对性、close 镜头目标。白名单（pose/motion 注册表）
 * 在 web 端 validate.ts 做，避免 shared 反向依赖动效内容。
 */

import { z } from 'zod';
import { EXPRESSION_TAGS } from '../../emotion/expression';
import { PET_LINE_POOLS, type PetLinePoolId } from '../../interaction/pet-lines';
import { MOTION_DIRECTIONS } from '../../media/motion-asset';
import { conditionSchema } from '../conditions';
import { stagePositionSchema } from '../show';
import {
  CAMERA_PRESETS,
  MOVE_SPEEDS,
  SCRIPT_GESTURES,
  SCRIPT_LOOK_TARGETS,
  SCRIPT_PROP_ACTIONS,
  SEQUENCE_INTERRUPT_POLICIES,
  SEQUENCE_MAX_MS,
  SEQUENCE_MAX_STEPS,
  type Cue,
} from './contracts';

const fadeMsSchema = z.number().int().min(0).max(5000).optional();
const holdMsSchema = z.number().int().min(0).max(60_000).optional();
const idSchema = z.string().trim().min(1).max(160);
/** v6.0 M5：角色绑定；与 Scene.cast 同口径 */
const actorSchema = z.string().trim().min(1).max(80).optional();
const poolSchema = z.enum(Object.keys(PET_LINE_POOLS) as [PetLinePoolId, ...PetLinePoolId[]]);

const speakCueSchema = z.object({
  kind: z.literal('speak'),
  text: z.string().min(1).max(200).optional(),
  pool: poolSchema.optional(),
  tts: z.boolean().optional(),
  actor: actorSchema,
});

const branchCueSchema = z.object({
  kind: z.literal('branch'),
  if: conditionSchema,
  then: z.lazy(() => z.array(cueSchema)),
  else: z.lazy(() => z.array(cueSchema)).optional(),
});

const sequenceStepSchema = z
  .object({
    at: z.number().int().min(0).max(SEQUENCE_MAX_MS),
    wait: z.number().int().min(0).max(60_000).optional(),
    motion: idSchema.optional(),
    pose: idSchema.optional(),
    gesture: z.enum(SCRIPT_GESTURES).optional(),
    behavior: idSchema.optional(),
    direction: z.enum(MOTION_DIRECTIONS).optional(),
    intensity: z.number().min(0).max(1).optional(),
    fadeMs: fadeMsSchema,
  })
  .superRefine((step, ctx) => {
    const channels = [step.motion, step.pose, step.gesture, step.behavior].filter(
      (value) => value !== undefined,
    );
    if (channels.length > 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['motion'],
        message: 'sequence 步骤只能有一个身体通道',
      });
    }
    if (channels.length === 0 && !step.wait) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['wait'],
        message: 'sequence 步骤至少要有身体通道或 wait',
      });
    }
  });

const moveDestinationSchema = z.union([
  z.object({ slot: idSchema }),
  stagePositionSchema,
  z.object({ near: idSchema }),
]);

const moveFacingSchema = z.union([
  z.literal('camera'),
  z.object({ actor: idSchema }),
  z.object({ angle: z.number().min(-Math.PI * 2).max(Math.PI * 2) }),
]);

/** Cue zod 校验（branch 递归；未知 kind 与非法参数均带路径拒绝） */
export const cueSchema: z.ZodType<Cue> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('pose'), preset: idSchema, fadeMs: fadeMsSchema, actor: actorSchema }),
    z.object({
      kind: z.literal('gesture'),
      gesture: z.enum(SCRIPT_GESTURES),
      intensity: z.number().min(0).max(1).optional(),
      actor: actorSchema,
    }),
    z.object({
      kind: z.literal('motion'),
      motion: idSchema,
      loop: z.boolean().optional(),
      fadeMs: fadeMsSchema,
      direction: z.enum(MOTION_DIRECTIONS).optional(),
      actor: actorSchema,
    }),
    z.object({ kind: z.literal('behavior'), behavior: idSchema, actor: actorSchema }),
    z.object({
      kind: z.literal('scene'),
      scene: idSchema,
      action: z.enum(['show', 'hide']),
      actor: actorSchema,
    }),
    z.object({
      kind: z.literal('scale'),
      to: z.number().min(0.6).max(1.8),
      durationMs: z.number().int().min(0).max(5000).optional(),
      ease: z.enum(['linear', 'ease-in-out']).optional(),
      returnOnEnd: z.boolean().optional(),
      actor: actorSchema,
    }),
    z.object({
      kind: z.literal('prop'),
      prop: idSchema,
      action: z.enum(SCRIPT_PROP_ACTIONS),
      target: idSchema.optional(),
      slot: idSchema.optional(),
      position: stagePositionSchema.optional(),
      pair: z.object({ base: idSchema, on: idSchema }).optional(),
      actor: actorSchema,
    }),
    z.object({
      kind: z.literal('expression'),
      tag: z.enum(EXPRESSION_TAGS),
      holdMs: holdMsSchema,
      actor: actorSchema,
    }),
    z.object({
      kind: z.literal('look'),
      target: z.enum(SCRIPT_LOOK_TARGETS),
      weight: z.number().min(0).max(1).optional(),
      holdMs: holdMsSchema,
      actor: actorSchema,
    }),
    z.object({
      kind: z.literal('line'),
      pool: poolSchema,
      ms: z.number().int().min(0).max(60_000).optional(),
      actor: actorSchema,
    }),
    speakCueSchema,
    z.object({ kind: z.literal('wait'), ms: z.number().int().min(0).max(600_000) }),
    branchCueSchema,
    z.object({
      kind: z.literal('sound'),
      sound: idSchema,
      volume: z.number().min(0).max(1).optional(),
    }),
    z.object({
      kind: z.literal('effect'),
      effect: idSchema,
      params: z.record(z.number()).optional(),
    }),
    z.object({
      kind: z.literal('move'),
      target: z.enum(['random', 'center', 'away-from-pointer']).optional(),
      to: moveDestinationSchema.optional(),
      facing: moveFacingSchema.optional(),
      durationMs: z.number().int().min(0).max(60_000).optional(),
      speed: z.enum(MOVE_SPEEDS).optional(),
      actor: actorSchema,
    }),
    z.object({
      kind: z.literal('emit'),
      event: idSchema,
      payload: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
    }),
    z.object({
      kind: z.literal('camera'),
      preset: z.enum(CAMERA_PRESETS),
      target: z.string().trim().min(1).max(160).optional(),
      durationMs: z.number().int().min(0).max(60_000).optional(),
    }),
    z.object({
      kind: z.literal('sequence'),
      steps: z.array(sequenceStepSchema).min(1).max(SEQUENCE_MAX_STEPS),
      totalMs: z.number().int().min(1).max(SEQUENCE_MAX_MS),
      interrupt: z.enum(SEQUENCE_INTERRUPT_POLICIES).optional(),
      actor: actorSchema,
    }),
  ]).superRefine((cue, ctx) => {
    if (cue.kind === 'move') {
      if ((cue.target === undefined) === (cue.to === undefined)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['to'],
          message: 'move 需要 target 与 to 二选一',
        });
      }
      return;
    }
    if (cue.kind === 'prop') {
      if (cue.action === 'give' && !cue.target) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['target'],
          message: 'give 需要 target（接收角色）',
        });
      }
      if (cue.pair && cue.pair.base === cue.pair.on) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['pair', 'on'],
          message: 'pair 不能引用同一道具',
        });
      }
      return;
    }
    if (cue.kind === 'camera') {
      if (cue.preset === 'close' && !cue.target) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['target'],
          message: 'close 镜头需要 target',
        });
      }
      return;
    }
    if (cue.kind !== 'sequence') return;
    let lastAt = -1;
    let lastEnd = 0;
    cue.steps.forEach((step, index) => {
      if (step.at <= lastAt) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['steps', index, 'at'],
          message: 'sequence 步骤的 at 必须严格递增',
        });
      }
      lastAt = step.at;
      lastEnd = Math.max(lastEnd, step.at + (step.wait ?? 0));
    });
    if (cue.totalMs < lastEnd) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['totalMs'],
        message: `sequence totalMs 不能早于 ${lastEnd}`,
      });
    }
  }),
);
