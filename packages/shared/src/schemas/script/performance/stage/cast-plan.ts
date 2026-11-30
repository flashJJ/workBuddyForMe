/**
 * v6.0 M5：三席选角与旧剧本角色回填（纯函数）。
 *
 * 排序以「最近出场少」为主，关系/情绪为次；同分用 seed 稳定打散。
 * 生成器历史剧本没有 cast/actor，这里按台词顺序轮流分配，让三席都能上台。
 */

import type { Cue } from '../../cues';
import type { Scene } from '../../scene';

export type ShowCastMood = 'good' | 'normal' | 'low';

export interface ShowCastCandidate {
  /** `actor:<id>` 或裸 id */
  id: string;
  /** 最近出场次数（越少越优先） */
  recentCount: number;
  /** 关系等级 0–3 */
  relationship: number;
  /** 与当前情绪的匹配度 0–1 */
  moodAffinity?: number;
}

export interface SelectShowCastOptions {
  size: number;
  mood?: ShowCastMood;
  seed?: number;
}

function hash(text: string): number {
  let value = 5381;
  for (let index = 0; index < text.length; index += 1) {
    value = ((value << 5) + value + text.charCodeAt(index)) | 0;
  }
  return Math.abs(value);
}

function score(candidate: ShowCastCandidate, mood: ShowCastMood, seed: number): number {
  const moodBonus =
    mood === 'good' ? (candidate.moodAffinity ?? 0.5) * 2 : mood === 'low' ? 1.5 : 1;
  const jitter = (hash(`${candidate.id}:${seed}`) % 1000) / 1000;
  return candidate.relationship * 2 + moodBonus - candidate.recentCount * 10 + jitter * 0.5;
}

/** 选 1–N 人；返回 `actor:` 前缀 id */
export function selectShowCast(
  candidates: readonly ShowCastCandidate[],
  options: SelectShowCastOptions,
): string[] {
  if (candidates.length === 0) return [];
  const size = Math.min(candidates.length, Math.max(1, Math.floor(options.size)));
  const mood = options.mood ?? 'normal';
  const seed = options.seed ?? 1;
  return [...candidates]
    .sort((a, b) => score(b, mood, seed) - score(a, mood, seed) || hash(a.id) - hash(b.id))
    .slice(0, size)
    .map((candidate) =>
      candidate.id.startsWith('actor:') ? candidate.id : `actor:${candidate.id}`,
    );
}

/** 一场结束后累加出场次数，供下一场均衡 */
export function bumpCastCounts(
  candidates: readonly ShowCastCandidate[],
  selected: readonly string[],
): ShowCastCandidate[] {
  const chosen = new Set(selected.map((id) => (id.startsWith('actor:') ? id : `actor:${id}`)));
  return candidates.map((candidate) => {
    const id = candidate.id.startsWith('actor:') ? candidate.id : `actor:${candidate.id}`;
    return chosen.has(id) ? { ...candidate, recentCount: candidate.recentCount + 1 } : candidate;
  });
}

function withActor<T extends Cue>(cue: T, actor: string): T {
  return { ...cue, actor } as T;
}

/**
 * 旧剧本回填：无 cast 时补 cast/showType/schemaVersion，并按台词轮换 actor。
 * 已有 cast 的剧本原样返回，避免覆盖作者意图。
 */
export function assignSceneCast(scene: Scene, cast: readonly string[]): Scene {
  if (scene.cast?.length || cast.length === 0) return scene;
  const actors = cast.map((id) => (id.startsWith('actor:') ? id : `actor:${id}`));
  let lineIndex = 0;
  const current = () => actors[Math.max(0, lineIndex - 1) % actors.length]!;
  const beats = scene.beats.map((beat) => {
    const cue = beat.cue;
    if (cue.kind === 'line' || cue.kind === 'speak') {
      const actor = actors[lineIndex % actors.length]!;
      lineIndex += 1;
      return { ...beat, cue: withActor(cue, actor) };
    }
    if (cue.kind === 'expression' || cue.kind === 'gesture' || cue.kind === 'look') {
      return { ...beat, cue: withActor(cue, current()) };
    }
    if (cue.kind === 'motion' || cue.kind === 'pose' || cue.kind === 'behavior') {
      return { ...beat, cue: withActor(cue, current()) };
    }
    if (cue.kind === 'sequence' || cue.kind === 'move') {
      return { ...beat, cue: withActor(cue, current()) };
    }
    if (cue.kind === 'prop') return { ...beat, cue: withActor(cue, actors[0]!) };
    return beat;
  });
  return {
    ...scene,
    schemaVersion: Math.max(2, scene.schemaVersion ?? 1),
    showType: scene.showType ?? 'dialogue',
    cast: actors,
    beats,
  };
}
