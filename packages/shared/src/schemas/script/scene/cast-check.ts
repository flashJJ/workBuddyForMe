import { z } from 'zod';
import type { Cue } from '../cues';

/**
 * v6.0 M5：场景 cast 校验（从 scene.ts 拆出守行数门禁）。
 *
 * 只用结构化输入，避免 scene.ts ↔ cast-check.ts 的循环依赖。
 */
export interface SceneCastInput {
  cast?: readonly string[];
  beats: readonly { cue: Cue }[];
}

/** 收集 cue（含 branch 递归）声明的执行角色 */
export function collectCueActors(cue: Cue, out: Set<string> = new Set()): Set<string> {
  const actor = (cue as { actor?: unknown }).actor;
  if (typeof actor === 'string' && actor.trim()) out.add(actor.trim());
  if (cue.kind === 'branch') {
    for (const child of cue.then) collectCueActors(child, out);
    for (const child of cue.else ?? []) collectCueActors(child, out);
  }
  return out;
}

/** actor 必须出现在 cast 中，避免舞台把 cue 派给不存在的角色 */
export function checkSceneActors(scene: SceneCastInput, ctx: z.RefinementCtx): void {
  const cast = new Set(scene.cast ?? []);
  scene.beats.forEach((beat, index) => {
    for (const actor of collectCueActors(beat.cue)) {
      if (cast.size === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['beats', index, 'cue', 'actor'],
          message: `使用 actor（${actor}）需要先声明 cast`,
        });
      } else if (!cast.has(actor)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['beats', index, 'cue', 'actor'],
          message: `actor ${actor} 不在 cast 中`,
        });
      }
    }
  });
}
