/**
 * v6.0 M0：演出类型与舞台预设（剧本 schema v2）。
 *
 * 只冻结契约，不描述渲染：`stage` 里的坐标是米制舞台坐标，
 * 2D 槽位布局由编译期按比例映射（见 02-performance-model.md §3.2）。
 */

import { z } from 'zod';

/** 演出类型：决定允许的 cue 子集与模板（M4 起使用） */
export const SHOW_TYPES = ['dialogue', 'song', 'dance', 'skit'] as const;
export type ShowType = (typeof SHOW_TYPES)[number];
export const showTypeSchema = z.enum(SHOW_TYPES);

/** 3D 小剧场可行走范围：x/z ∈ [-5, 5] 米；越界在编译期拒绝 */
export const STAGE_LIMIT_METERS = 5;

/** 灯光情绪预设（M2 起接入；此处只冻结枚举） */
export const STAGE_LIGHTING_PRESETS = ['warm', 'cool', 'spot', 'none'] as const;
export type StageLightingPreset = (typeof STAGE_LIGHTING_PRESETS)[number];

const idSchema = z.string().trim().min(1).max(80);

export const stagePositionSchema = z.object({
  x: z.number().min(-STAGE_LIMIT_METERS).max(STAGE_LIMIT_METERS),
  z: z.number().min(-STAGE_LIMIT_METERS).max(STAGE_LIMIT_METERS),
});
export type StagePosition = z.infer<typeof stagePositionSchema>;

/** 场景舞台预设：站位 / 背景 / 灯光；缺省沿用当前舞台 */
export const stagePresetSchema = z.object({
  /** 背景预设 id（与具体背景资源解耦） */
  backdrop: idSchema.optional(),
  /** 角色 id（actor:<id>）→ 站位；未列出的角色用默认槽位 */
  positions: z.record(idSchema, stagePositionSchema).optional(),
  lighting: z.enum(STAGE_LIGHTING_PRESETS).optional(),
});
export type StagePreset = z.infer<typeof stagePresetSchema>;
