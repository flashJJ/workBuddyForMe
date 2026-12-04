/**
 * v6.16 M1：多幕演出契约（2–3 幕）。
 *
 * 幕是「时间轴上的换景点」：进入新幕时清掉上一幕的遗留（动作/道具/场景组/缩放），
 * 再应用本幕声明的场景组与在场客串；台词与动作仍共用同一条 beats 时间轴。
 */

import { z } from 'zod';
import { BEAT_MAX_MS, idSchema } from './limits';

export const SCENE_MIN_ACTS = 2;
export const SCENE_MAX_ACTS = 3;
/** 单幕最多在场客串（与 SCENE_MAX_GUESTS 同口径） */
export const SCENE_ACT_MAX_GUESTS = 2;

export const sceneActSchema = z.object({
  /** 幕 id（展示与排查；同一场景内唯一） */
  id: z.string().trim().min(1).max(40),
  /** 幕开始时刻（ms，相对场景起点）；首幕必须 0 */
  at: z.number().int().min(0).max(BEAT_MAX_MS),
  /** 幕标题（可选，舞台叠层展示） */
  label: z.string().trim().max(40).optional(),
  /** 本幕场景组（可选；进入时对全部常驻演员生效） */
  scene: idSchema.optional(),
  /** 本幕在场客串 id（必须已在 scene.guests 声明） */
  guests: z.array(idSchema).max(SCENE_ACT_MAX_GUESTS).optional(),
});
export type SceneAct = z.infer<typeof sceneActSchema>;

export interface SceneActIssue {
  index: number;
  field: 'at' | 'guests';
  message: string;
}

/** 幕落在场景时间轴内，且本幕客串必须在 guests 中声明（纯函数，便于单测与加载期复用） */
export function sceneActIssues(
  acts: readonly SceneAct[],
  opts: { lastBeatAt: number; guestIds: readonly string[] },
): SceneActIssue[] {
  const guestIds = new Set(opts.guestIds);
  const issues: SceneActIssue[] = [];
  acts.forEach((act, index) => {
    if (act.at > opts.lastBeatAt) {
      issues.push({ index, field: 'at', message: '幕开始不能晚于最后一条 beat' });
    }
    for (const id of act.guests ?? []) {
      if (!guestIds.has(id)) {
        issues.push({ index, field: 'guests', message: `客串 ${id} 未在 guests 中声明` });
      }
    }
  });
  return issues;
}

export const sceneActsSchema = z
  .array(sceneActSchema)
  .min(SCENE_MIN_ACTS, `多幕至少 ${SCENE_MIN_ACTS} 幕`)
  .max(SCENE_MAX_ACTS, `多幕最多 ${SCENE_MAX_ACTS} 幕`)
  .superRefine((acts, ctx) => {
    const seen = new Set<string>();
    acts.forEach((act, index) => {
      if (index === 0 && act.at !== 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [0, 'at'],
          message: '首幕必须从 0 开始',
        });
      }
      const previous = acts[index - 1]?.at ?? -1;
      if (act.at < previous) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, 'at'],
          message: 'acts 需按 at 升序',
        });
      }
      if (seen.has(act.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, 'id'],
          message: `幕 id 重复：${act.id}`,
        });
      }
      seen.add(act.id);
    });
  });
