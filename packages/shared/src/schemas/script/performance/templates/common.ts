/**
 * v6.0 M4：模板共用的纯函数工具。
 *
 * 只做确定性的数据整理：角色 id 归一化、主题散列、站位表、beat 排序与台词 cue。
 * 不引用 web 端动作/道具注册表，白名单校验由调用方完成。
 */

import type { Beat, Scene } from '../../scene';
import type { Cue } from '../../cues';
import type { PetLinePoolId } from '../../../interaction/pet-lines';
import type { StageLightingPreset } from '../../show';
import type { ShowTemplateParams } from './types';

export interface TemplateActor {
  /** `actor:<id>`，用于 cast / facing / give */
  id: string;
  /** 裸 id，用于标题与日志 */
  ref: string;
}

const ACTOR_PREFIX = 'actor:';

/** 去空格、去重、裸 id 补 `actor:`；顺序保持入参顺序 */
export function normalizeCast(cast: readonly string[]): TemplateActor[] {
  const seen = new Set<string>();
  const actors: TemplateActor[] = [];
  for (const raw of cast) {
    const ref = raw.trim().replace(ACTOR_PREFIX, '');
    if (!ref) continue;
    const id = `${ACTOR_PREFIX}${ref}`;
    if (seen.has(id)) continue;
    seen.add(id);
    actors.push({ id, ref });
  }
  return actors;
}

/** djb2 变体：同一主题 + 种子始终得到同一偏移 */
export function hashText(text: string): number {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

/** 循环轮换：offset 可正可负 */
export function rotate<T>(items: readonly T[], offset: number): T[] {
  if (items.length === 0) return [];
  const start = ((offset % items.length) + items.length) % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

/** 按人数给站位：1 中；2 左右；3 左中右 */
export function stagePositions(
  actors: readonly TemplateActor[],
): Record<string, { x: number; z: number }> {
  if (actors.length <= 1) return actors.length === 1 ? { [actors[0]!.id]: { x: 0, z: 0.4 } } : {};
  if (actors.length === 2) {
    return {
      [actors[0]!.id]: { x: -0.9, z: 0.25 },
      [actors[1]!.id]: { x: 0.9, z: 0.25 },
    };
  }
  return {
    [actors[0]!.id]: { x: -1.4, z: 0.2 },
    [actors[1]!.id]: { x: 0, z: 0.65 },
    [actors[2]!.id]: { x: 1.4, z: 0.2 },
  };
}

/** 统一按 at 升序（同刻保持插入顺序）；避免模板拼接时手写顺序出错 */
export function sortBeats(beats: readonly Beat[]): Beat[] {
  return beats
    .map((beat, index) => ({ beat, index }))
    .sort((a, b) => a.beat.at - b.beat.at || a.index - b.index)
    .map((item) => item.beat);
}

export function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** 台词 cue：有外部台词用 speak，否则用 i18n 台词池 */
export function lineCue(
  params: ShowTemplateParams,
  index: number,
  pool: PetLinePoolId,
  ms: number,
  actor?: string,
): Cue {
  const lines = params.lines ?? [];
  if (lines.length > 0) {
    const text = lines[index % lines.length]!.trim();
    return { kind: 'speak', text, tts: true, ...(actor ? { actor } : {}) };
  }
  return {
    kind: 'line',
    pool: params.linePool ?? pool,
    ms: clampInt(ms, 0, 60_000),
    ...(actor ? { actor } : {}),
  };
}

/** 场景骨架：v2 + 舞台站位；具体 beats 由模板填充 */
export function templateScene(
  params: ShowTemplateParams,
  showType: Scene['showType'],
  actors: readonly TemplateActor[],
  beats: readonly Beat[],
  lighting?: StageLightingPreset,
): Scene {
  return {
    id: params.id.trim(),
    schemaVersion: 2,
    triggers: [],
    priority: 2,
    cooldownMs: 0,
    interrupt: 'all',
    showType,
    cast: actors.map((actor) => actor.id),
    stage: { positions: stagePositions(actors), ...(lighting ? { lighting } : {}) },
    beats: sortBeats(beats),
  };
}
