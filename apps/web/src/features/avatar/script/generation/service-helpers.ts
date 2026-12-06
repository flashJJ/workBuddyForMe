/**
 * v6.1：生成服务的纯工具（从 service.ts 抽出，控制单文件行数）。
 */

import type { Memory } from '@wbfm/shared/types';
import {
  SCRIPT_STAGE_MOTIONS,
  STAGE_SAFE_BEHAVIORS,
  type PetScriptSceneMeta,
  type Scene,
} from '@wbfm/shared/schemas';
import type { ScriptPrimitiveCatalog } from '../validation/registry';
import type { PetScriptJournalSource } from './journal';
import type { PetScriptGenerationRequest } from '@wbfm/shared/schemas';
import { profileContextForPrompt } from './profile';
import { GENERATED_SCENE_TRIGGERS } from './constants';
import type { StoryState } from './story';

export interface PetScriptGeneratorInput extends PetScriptGenerationRequest {
  /** P8.6：自动窗口生成标记为 auto，手动/事件生成缺省 manual */
  source?: PetScriptJournalSource;
}

export function pickTrigger(requested: string | undefined, random: () => number): string {
  const allowed = GENERATED_SCENE_TRIGGERS;
  if (requested && (allowed as readonly string[]).includes(requested)) return requested;
  const index = Math.min(allowed.length - 1, Math.max(0, Math.floor(random() * allowed.length)));
  return allowed[index] ?? 'touch::body::tap';
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : '生成失败';
}

/** 记忆库读取失败不应阻断生成：降级为无画像 */
export function readProfile(memories: (() => readonly Memory[]) | undefined): string | null {
  if (!memories) return null;
  try {
    return profileContextForPrompt(memories());
  } catch {
    return null;
  }
}

/** 提取本场母题：道具与台词池，用于近期去重 */
export function sceneMotifs(scene: Scene): { props: string[]; linePools: string[] } {
  const props = new Set<string>();
  const linePools = new Set<string>();
  for (const beat of scene.beats) {
    if (beat.cue.kind === 'prop') props.add(beat.cue.prop);
    if (beat.cue.kind === 'line') linePools.add(beat.cue.pool);
  }
  return { props: [...props], linePools: [...linePools] };
}

/** 阶段 3：从剧情状态回填队列场景的 theme/tags 与弱偏好 */
export function sceneMetaFor(
  story: StoryState,
  scenes: readonly Scene[],
): Record<string, PetScriptSceneMeta> {
  const queued = new Set(scenes.map((scene) => scene.id));
  const meta: Record<string, PetScriptSceneMeta> = {};
  for (const entry of story.recent) {
    if (!queued.has(entry.sceneId)) continue;
    meta[entry.sceneId] = {
      theme: entry.theme,
      tags: entry.tags,
      ...(entry.moods?.length ? { moods: entry.moods } : {}),
      ...(entry.hours?.length ? { hours: entry.hours } : {}),
    };
  }
  return meta;
}

/** v6.18：生成期目录只保留舞台实际执行的 motion/behavior，消除「动作降级」（B-119） */
export function stageSafePrimitives(primitives: ScriptPrimitiveCatalog): ScriptPrimitiveCatalog {
  return {
    ...primitives,
    motions: primitives.motions.filter((id) => SCRIPT_STAGE_MOTIONS.includes(id)),
    behaviors: primitives.behaviors.filter((id) => STAGE_SAFE_BEHAVIORS.includes(id)),
  };
}
