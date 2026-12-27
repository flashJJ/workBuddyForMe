/**
 * v6.3 M3：智能体表演工具入参的 zod 契约（v7.22 从 tool-inputs.ts 拆出，保持行数门禁）。
 * 导出路径经 tool-inputs.ts 的 `export *` 保持不变。
 */
import { z } from 'zod';
import { EXPRESSION_TAGS } from '../../../emotion/expression';
import {
  CAMERA_PRESETS,
  SCRIPT_PROP_ACTIONS,
  SEQUENCE_INTERRUPT_POLICIES,
} from '../../../script/cues/contracts';
import { STAGE_LIGHTING_PRESETS, stagePositionSchema } from '../../../script/show';
import {
  PET_PERFORMANCE_MAX_SEQUENCE_ITEMS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_PERFORMANCE_SAY_MAX_CHARS,
  PET_PERFORMANCE_SAY_MAX_DURATION_MS,
  PET_PERFORMANCE_SAY_MIN_DURATION_MS,
} from '../constants';
import { MOTION_REFERENCE_MAX } from '../../../media/motion-asset';
import {
  petMoveDestinationSchema,
  petMoveFacingSchema,
  petPublicSequenceStepSchema,
} from '../directives';

export const PET_PERFORM_TOOL_NAMES = [
  'pet_capabilities',
  'pet_say',
  'pet_act',
  'pet_prop',
  'pet_stage',
  'pet_perform',
  'pet_comfort',
  'pet_config',
] as const;
export type PetPerformToolName = (typeof PET_PERFORM_TOOL_NAMES)[number];

const idSchema = z.string().trim().min(1).max(80);
const motionIdSchema = z.string().trim().min(1).max(MOTION_REFERENCE_MAX);
const holdMsSchema = z.number().int().min(0).max(PET_PERFORMANCE_MAX_SEQUENCE_MS);

export const petCapabilitiesInputSchema = z
  .object({
    kind: z
      .enum(['motions', 'poses', 'expressions', 'props', 'scenes', 'stage', 'say', 'programs'])
      .optional(),
    /** 按 id 子串过滤（不区分大小写） */
    query: z.string().trim().max(80).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().min(0).max(1_000).optional(),
  })
  .strict();
export type PetCapabilitiesInput = z.infer<typeof petCapabilitiesInputSchema>;

export const petSayInputSchema = z
  .object({
    text: z.string().min(1).max(PET_PERFORMANCE_SAY_MAX_CHARS),
    durationMs: z
      .number()
      .int()
      .min(PET_PERFORMANCE_SAY_MIN_DURATION_MS)
      .max(PET_PERFORMANCE_SAY_MAX_DURATION_MS)
      .optional(),
    expression: z.enum(EXPRESSION_TAGS).optional(),
  })
  .strict();
export type PetSayInput = z.infer<typeof petSayInputSchema>;

export const petActInputSchema = z
  .object({
    kind: z.enum(['motion', 'pose', 'expression']),
    /** motion 最长 127（兼容 motion:<120 fileRef>）；pose 保持 80。 */
    id: z.union([motionIdSchema, idSchema]).optional(),
    /** expression 的标签 */
    tag: z.enum(EXPRESSION_TAGS).optional(),
    intensity: z.number().min(0).max(1).optional(),
    holdMs: holdMsSchema.optional(),
    loop: z.boolean().optional(),
    fadeMs: z.number().int().min(0).max(2_000).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === 'expression' && !value.tag) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tag'], message: '表情指令需要 tag' });
    }
    if (value.kind !== 'expression' && !value.id) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['id'], message: `${value.kind} 指令需要 id` });
    }
    if (value.kind === 'pose' && value.id && value.id.length > 80) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['id'], message: 'pose id 最长 80' });
    }
  });
export type PetActInput = z.infer<typeof petActInputSchema>;

export const petPropInputSchema = z
  .object({
    prop: idSchema,
    action: z.enum(SCRIPT_PROP_ACTIONS),
    hand: z.enum(['left', 'right', 'both']).optional(),
    slot: idSchema.optional(),
    position: stagePositionSchema.optional(),
  })
  .strict();
export type PetPropInput = z.infer<typeof petPropInputSchema>;

export const petStageInputSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('move'),
      to: petMoveDestinationSchema,
      facing: petMoveFacingSchema.optional(),
      durationMs: holdMsSchema.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('camera'),
      preset: z.enum(CAMERA_PRESETS),
      target: idSchema.optional(),
      durationMs: z.number().int().min(100).max(5_000).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('lighting'),
      preset: z.enum(STAGE_LIGHTING_PRESETS),
    })
    .strict(),
]);
export type PetStageInput = z.infer<typeof petStageInputSchema>;

/** 直接编排：items 与 programId 二选一 */
export const petPerformItemsSchema = z
  .object({
    items: z.array(petPublicSequenceStepSchema).min(1).max(PET_PERFORMANCE_MAX_SEQUENCE_ITEMS),
    totalMs: z.number().int().min(0).max(PET_PERFORMANCE_MAX_SEQUENCE_MS).optional(),
    interrupt: z.enum(SEQUENCE_INTERRUPT_POLICIES).optional(),
  })
  .strict();
export type PetPerformItemsInput = z.infer<typeof petPerformItemsSchema>;

/** 复用「她的小节目」 */
export const petPerformProgramSchema = z.object({ programId: idSchema }).strict();
export type PetPerformProgramInput = z.infer<typeof petPerformProgramSchema>;

/** 播放内置场戏（与 programId/items 三选一） */
export const petPerformSceneSchema = z.object({ sceneId: idSchema }).strict();
export type PetPerformSceneInput = z.infer<typeof petPerformSceneSchema>;

export const petPerformInputSchema = z.union([
  petPerformProgramSchema,
  petPerformSceneSchema,
  petPerformItemsSchema,
]);
export type PetPerformInput = z.infer<typeof petPerformInputSchema>;

/** 真机修复：桌宠自身大小/舒适度（全部可选；省略即读取当前值） */
export const petComfortInputSchema = z
  .object({
    size: z.enum(['xxs', 'xs', 'sm', 'md', 'lg']).optional(),
    scale: z.number().min(0.6).max(1.5).optional(),
    opacity: z.number().min(0.2).max(1).optional(),
    quiet: z.boolean().optional(),
  })
  .strict();
export type PetComfortInput = z.infer<typeof petComfortInputSchema>;

/** 真机修复：桌宠剩余行为配置（全部可选；省略即读取当前值） */
export const petConfigInputSchema = z
  .object({
    clickThrough: z.boolean().optional(),
    presenceEnabled: z.boolean().optional(),
    presenceSensitivity: z.enum(['low', 'balanced', 'high']).optional(),
    typingEnabled: z.boolean().optional(),
    scenePropsEnabled: z.boolean().optional(),
    privacyMode: z.enum(['off', 'manual', 'auto']).optional(),
    roamingEnabled: z.boolean().optional(),
    roamingPausePolicy: z.enum(['conservative', 'standard']).optional(),
    proactiveEnabled: z.boolean().optional(),
    proactiveIdleSeconds: z.number().int().min(30).max(3600).optional(),
  })
  .strict();
export type PetConfigInput = z.infer<typeof petConfigInputSchema>;
