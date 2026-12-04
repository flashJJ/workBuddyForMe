/**
 * v6.13 M1：场景组内容包（`payload/scene-sets.json`）。
 *
 * 只声明已登记的 stage 道具与落点，不携带代码；id 统一 `scene.` 前缀，
 * 与内置或跨包重名时整条拒绝（加载期校验见 `validatePerformanceRefs`）。
 */

import { z } from 'zod';

export const SCENE_SET_ID_PREFIX = 'scene.';
export const SCENE_SET_PACK_MAX = 20;
export const SCENE_SET_MAX_ITEMS = 20;

export const SCENE_SET_PRESETS = ['pet', 'stage'] as const;
export type SceneSetPreset = (typeof SCENE_SET_PRESETS)[number];

const sceneSetItemSchema = z.object({
  /** 资产 id（prop-manifest 或内容包道具） */
  id: z.string().trim().min(1).max(80),
  /** 同道具多实例时的实例键，缺省 = 资产 id */
  key: z.string().trim().min(1).max(80).optional(),
  /** 舞台预设下按演员席位锚定 */
  seat: z.enum(['left', 'center', 'right']).optional(),
  /** 世界坐标（米），y 为道具底部 */
  x: z.number().min(-10).max(10),
  y: z.number().min(-2).max(5),
  z: z.number().min(-10).max(10),
  rotationY: z.number().min(-Math.PI * 2).max(Math.PI * 2),
  scale: z.number().min(0.05).max(10).optional(),
});
export type SceneSetItemSpec = z.infer<typeof sceneSetItemSchema>;

export const sceneSetSpecSchema = z
  .object({
    id: z
      .string()
      .trim()
      .max(80)
      .regex(/^scene\.[a-z0-9][a-z0-9._-]*$/, '场景组 id 必须形如 scene.<小写字母/数字>'),
    presets: z.object({
      pet: z.array(sceneSetItemSchema).min(1).max(SCENE_SET_MAX_ITEMS).optional(),
      stage: z.array(sceneSetItemSchema).min(1).max(SCENE_SET_MAX_ITEMS).optional(),
    }),
  })
  .superRefine((value, ctx) => {
    if (!value.presets.pet && !value.presets.stage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['presets'],
        message: '场景组至少声明 pet 或 stage 之一',
      });
    }
  });
export type SceneSetSpec = z.infer<typeof sceneSetSpecSchema>;

export const sceneSetPackPayloadSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(200).default(''),
    sceneSets: z
      .array(sceneSetSpecSchema)
      .min(1, '至少包含 1 个场景组')
      .max(SCENE_SET_PACK_MAX, `最多 ${SCENE_SET_PACK_MAX} 个场景组`),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.sceneSets.forEach((spec, index) => {
      if (seen.has(spec.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sceneSets', index, 'id'],
          message: `场景组 id 重复：${spec.id}`,
        });
      }
      seen.add(spec.id);
    });
  });
export type SceneSetPackPayload = z.infer<typeof sceneSetPackPayloadSchema>;
