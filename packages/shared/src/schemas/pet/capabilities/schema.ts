/**
 * v6.3 M0：能力清单形状（Pet Capability Manifest）。
 *
 * `version` 是 schema 版本，`digest` 是内容指纹（智能体缓存失效用）。
 * 清单内各列表 id 唯一；场戏引用的道具必须出现在 props 里。
 */

import { z } from 'zod';
import { EXPRESSION_TAGS } from '../../emotion/expression';
import { CAMERA_PRESETS } from '../../script/cues/contracts';
import { STAGE_LIGHTING_PRESETS } from '../../script/show';

export const PET_CAPABILITY_MANIFEST_VERSION = 1;
export const PET_CAPABILITY_SOURCES = ['builtin', 'pack', 'catalog'] as const;
export type PetCapabilitySource = (typeof PET_CAPABILITY_SOURCES)[number];

const entryIdSchema = z.string().trim().min(1).max(80);
// 动态 VRMA 使用统一目录引用（最长 127）；其他条目仍沿用 80 上限。
const motionIdSchema = z.string().trim().min(1).max(127);

export const petCapabilityMotionSchema = z
  .object({
    id: motionIdSchema,
    durationMs: z.number().int().nonnegative(),
    loop: z.boolean(),
    source: z.enum(PET_CAPABILITY_SOURCES),
  })
  .strict();
export type PetCapabilityMotion = z.infer<typeof petCapabilityMotionSchema>;

export const petCapabilityPropSchema = z
  .object({
    id: entryIdSchema,
    /** hand = 可手持；stage = 场景/承托件 */
    kind: z.enum(['hand', 'stage']),
    license: z.string().min(1).optional(),
    hand: z.enum(['left', 'right', 'both']).optional(),
    restY: z.number().optional(),
    topY: z.number().optional(),
    placeOffset: z.tuple([z.number(), z.number()]).optional(),
    /** 可用动作（manifest 的 usePose） */
    use: z.string().min(1).optional(),
    /** 场景座椅：可作为 prop sit/stand 的目标 */
    seat: z.boolean().optional(),
  })
  .strict();
export type PetCapabilityProp = z.infer<typeof petCapabilityPropSchema>;

export const petCapabilitySceneSchema = z
  .object({
    id: entryIdSchema,
    /** 计划时长（毫秒）：末拍 + 兜底，不早于 1s */
    durationMs: z.number().int().nonnegative(),
    /** 场戏用到的道具 id（必须出现在 props 里） */
    props: z.array(entryIdSchema),
  })
  .strict();
export type PetCapabilityScene = z.infer<typeof petCapabilitySceneSchema>;

export const petCapabilityStageSchema = z
  .object({
    camera: z.array(z.enum(CAMERA_PRESETS)).min(1),
    lighting: z.array(z.enum(STAGE_LIGHTING_PRESETS)).min(1),
    slots: z.array(entryIdSchema).min(1),
    defaultMoveDurationMs: z.number().int().positive(),
  })
  .strict();

export const petCapabilitySaySchema = z
  .object({
    maxChars: z.number().int().positive(),
    maxDurationMs: z.number().int().positive(),
    expressions: z.array(z.enum(EXPRESSION_TAGS)).min(1),
  })
  .strict();

export const petCapabilityLimitsSchema = z
  .object({
    maxSequenceMs: z.number().int().positive(),
    maxSequenceItems: z.number().int().positive(),
    maxCallsPerTurn: z.number().int().positive(),
  })
  .strict();

export const petCapabilityManifestSchema = z
  .object({
    version: z.number().int().positive(),
    digest: z.string().length(8),
    /** 动态清单对应的当前实际 rig；静态内置清单不声明 rig。 */
    rig: z.enum(['vrm0', 'vrm1', 'live2d']).nullable().optional(),
    motions: z.array(petCapabilityMotionSchema),
    poses: z.array(entryIdSchema),
    expressions: z.array(z.enum(EXPRESSION_TAGS)),
    props: z.array(petCapabilityPropSchema),
    scenes: z.array(petCapabilitySceneSchema),
    stage: petCapabilityStageSchema,
    say: petCapabilitySaySchema,
    limits: petCapabilityLimitsSchema,
  })
  .strict()
  .superRefine((manifest, ctx) => {
    checkUnique(manifest.motions.map((item) => item.id), 'motions', ctx);
    checkUnique(manifest.poses, 'poses', ctx);
    checkUnique(manifest.props.map((item) => item.id), 'props', ctx);
    checkUnique(manifest.scenes.map((item) => item.id), 'scenes', ctx);
    const propIds = new Set(manifest.props.map((item) => item.id));
    manifest.scenes.forEach((scene, sceneIndex) => {
      scene.props.forEach((prop, propIndex) => {
        if (propIds.has(prop)) return;
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['scenes', sceneIndex, 'props', propIndex],
          message: `场戏 ${scene.id} 引用了未登记道具 ${prop}`,
        });
      });
    });
  });
export type PetCapabilityManifest = z.infer<typeof petCapabilityManifestSchema>;

function checkUnique(values: readonly string[], field: string, ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  values.forEach((value, index) => {
    if (!seen.has(value)) {
      seen.add(value);
      return;
    }
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [field, index],
      message: `${field} 存在重复 id ${value}`,
    });
  });
}
