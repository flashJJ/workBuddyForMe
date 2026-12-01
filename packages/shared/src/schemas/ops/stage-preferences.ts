/**
 * v6.2 M4：观众侧舞台偏好（设置页「她的舞台」）。
 *
 * 只做默认值：脚本 cue 仍然优先（camera/lighting），
 * outfit 是内置衣橱试点（当前只有雪团夜蓝一套贴图）。
 */

import { z } from 'zod';
import { CAMERA_PRESETS } from '../script/cues/contracts';
import { STAGE_LIGHTING_PRESETS } from '../script/show';

/** 衣橱试点 id：default = 内置默认服装 */
export const STAGE_OUTFIT_IDS = ['default', 'xuetuan-night'] as const;
export type StageOutfitId = (typeof STAGE_OUTFIT_IDS)[number];

export const stagePreferencesSchema = z.object({
  /** null/缺省 = 跟随剧本 camera cue */
  camera: z.enum(CAMERA_PRESETS).nullable().optional(),
  /** null/缺省 = 跟随场景声明 / ShowType 默认 */
  lighting: z.enum(STAGE_LIGHTING_PRESETS).nullable().optional(),
  outfit: z.enum(STAGE_OUTFIT_IDS).optional(),
});
export type StagePreferences = z.infer<typeof stagePreferencesSchema>;

export const DEFAULT_STAGE_PREFERENCES: StagePreferences = {
  camera: null,
  lighting: null,
  outfit: 'default',
};
