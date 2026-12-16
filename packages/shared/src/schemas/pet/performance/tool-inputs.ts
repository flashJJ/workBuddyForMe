/**
 * v6.3 M3：智能体表演工具的共享入参契约。
 *
 * 内部工具（core）与 Pet MCP 共用这里的 zod / JSON Schema / 描述，
 * 避免两套工具面在字段与校验上漂移；转换函数统一产出 M0 指令。
 */
import { z } from 'zod';
import { EXPRESSION_TAGS } from '../../emotion/expression';
import {
  CAMERA_PRESETS,
  SCRIPT_PROP_ACTIONS,
  SEQUENCE_INTERRUPT_POLICIES,
} from '../../script/cues/contracts';
import { STAGE_LIGHTING_PRESETS, stagePositionSchema } from '../../script/show';
import type { PetCapabilityManifest } from '../capabilities/schema';
import {
  PET_PERFORMANCE_MAX_SEQUENCE_ITEMS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_PERFORMANCE_SAY_MAX_CHARS,
  PET_PERFORMANCE_SAY_MAX_DURATION_MS,
  PET_PERFORMANCE_SAY_MIN_DURATION_MS,
} from './constants';
import { MOTION_REFERENCE_MAX } from '../../media/motion-asset';
import {
  petMoveDestinationSchema,
  petMoveFacingSchema,
  petPublicSequenceStepSchema,
  type PetPerformanceAction,
  type PetSequenceDirective,
} from './directives';
import type { PetPerformanceProgram } from './program';

export const PET_PERFORM_TOOL_NAMES = [
  'pet_capabilities',
  'pet_say',
  'pet_act',
  'pet_prop',
  'pet_stage',
  'pet_perform',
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

export const petPerformInputSchema = z.union([petPerformProgramSchema, petPerformItemsSchema]);
export type PetPerformInput = z.infer<typeof petPerformInputSchema>;

export function toSayDirective(input: PetSayInput): PetPerformanceAction {
  return {
    kind: 'say',
    text: input.text,
    ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
    ...(input.expression ? { expression: input.expression } : {}),
  };
}

export function toActDirective(input: PetActInput): PetPerformanceAction {
  if (input.kind === 'expression') {
    return {
      kind: 'expression',
      tag: input.tag!,
      ...(input.intensity !== undefined ? { intensity: input.intensity } : {}),
      ...(input.holdMs !== undefined ? { holdMs: input.holdMs } : {}),
    };
  }
  if (input.kind === 'motion') {
    return {
      kind: 'motion',
      id: input.id!,
      ...(input.loop !== undefined ? { loop: input.loop } : {}),
      ...(input.fadeMs !== undefined ? { fadeMs: input.fadeMs } : {}),
    };
  }
  return {
    kind: 'pose',
    id: input.id!,
    ...(input.holdMs !== undefined ? { holdMs: input.holdMs } : {}),
  };
}

export function toPropDirective(input: PetPropInput): PetPerformanceAction {
  return {
    kind: 'prop',
    prop: input.prop,
    action: input.action,
    ...(input.hand ? { hand: input.hand } : {}),
    ...(input.slot ? { slot: input.slot } : {}),
    ...(input.position ? { position: input.position } : {}),
  };
}

export function toStageDirective(input: PetStageInput): PetPerformanceAction {
  if (input.action === 'lighting') {
    return { kind: 'lighting', preset: input.preset };
  }
  if (input.action === 'camera') {
    return {
      kind: 'camera',
      preset: input.preset,
      ...(input.target ? { target: input.target } : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
    };
  }
  return {
    kind: 'move',
    to: input.to,
    ...(input.facing ? { facing: input.facing } : {}),
    ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
  };
}

export function toPerformDirective(input: PetPerformItemsInput): PetSequenceDirective {
  return {
    kind: 'sequence',
    items: input.items,
    ...(input.totalMs !== undefined ? { totalMs: input.totalMs } : {}),
    ...(input.interrupt ? { interrupt: input.interrupt } : {}),
  };
}

/** 节目 → 与手写 items 同形的 sequence 指令 */
export function toProgramDirective(program: PetPerformanceProgram): PetSequenceDirective {
  return {
    kind: 'sequence',
    items: program.items,
    ...(program.totalMs !== undefined ? { totalMs: program.totalMs } : {}),
  };
}

/** 能力清单过滤/分页：query 按 id 子串匹配，kind 指定时只返回该分组 */
export function filterPetCapabilityManifest(
  manifest: PetCapabilityManifest,
  input: PetCapabilitiesInput = {},
  programs: readonly PetPerformanceProgram[] = [],
): Record<string, unknown> {
  const limit = input.limit ?? 100;
  const offset = input.offset ?? 0;
  const query = input.query?.trim().toLowerCase();
  const page = <T>(list: readonly T[]): T[] => list.slice(offset, offset + limit);
  const byId = <T extends { id: string }>(list: readonly T[]): T[] =>
    page(list.filter((item) => !query || item.id.toLowerCase().includes(query)));
  const strings = (list: readonly string[]): string[] =>
    page(list.filter((item) => !query || item.toLowerCase().includes(query)));
  /** 节目按 id/name 过滤，只回可枚举的最小面（执行时再取完整条目） */
  const summarizePrograms = () =>
    page(
      programs.filter(
        (item) =>
          !query ||
          item.id.toLowerCase().includes(query) ||
          item.name.toLowerCase().includes(query),
      ),
    ).map((item) => ({
      id: item.id,
      name: item.name,
      durationMs: item.totalMs ?? item.items[item.items.length - 1]?.atMs ?? 0,
      steps: item.items.length,
    }));

  const base = { version: manifest.version, digest: manifest.digest };
  switch (input.kind) {
    case 'motions':
      return { ...base, kind: 'motions', items: byId(manifest.motions) };
    case 'poses':
      return { ...base, kind: 'poses', items: strings(manifest.poses) };
    case 'expressions':
      return { ...base, kind: 'expressions', items: strings(manifest.expressions) };
    case 'props':
      return { ...base, kind: 'props', items: byId(manifest.props) };
    case 'scenes':
      return { ...base, kind: 'scenes', items: byId(manifest.scenes) };
    case 'stage':
      return { ...base, kind: 'stage', items: manifest.stage };
    case 'say':
      return { ...base, kind: 'say', items: manifest.say };
    case 'programs':
      return { ...base, kind: 'programs', items: summarizePrograms() };
    default:
      return {
        ...base,
        motions: byId(manifest.motions),
        poses: strings(manifest.poses),
        expressions: strings(manifest.expressions),
        props: byId(manifest.props),
        scenes: byId(manifest.scenes),
        stage: manifest.stage,
        say: manifest.say,
        limits: manifest.limits,
        programs: summarizePrograms(),
      };
  }
}

