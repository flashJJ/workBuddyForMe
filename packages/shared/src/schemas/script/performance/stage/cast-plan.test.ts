import { describe, expect, it } from 'vitest';
import type { Scene } from '../../scene';
import { assignSceneCast, bumpCastCounts, selectShowCast, type ShowCastCandidate } from './cast-plan';

const BASE: ShowCastCandidate[] = [
  { id: 'actor:xuetuan', recentCount: 0, relationship: 1, moodAffinity: 0.5 },
  { id: 'actor:rankaluli', recentCount: 0, relationship: 1, moodAffinity: 0.5 },
  { id: 'actor:feibi', recentCount: 0, relationship: 1, moodAffinity: 0.5 },
];

function sceneOf(): Scene {
  return {
    id: 'gen.cast',
    triggers: [],
    priority: 2,
    cooldownMs: 0,
    interrupt: 'all',
    beats: [
      { at: 0, cue: { kind: 'line', pool: 'ambient' } },
      { at: 1000, cue: { kind: 'gesture', gesture: 'nod' } },
      { at: 2000, cue: { kind: 'line', pool: 'ambient' } },
      { at: 3000, cue: { kind: 'prop', prop: 'teacup', action: 'hold' } },
    ],
  };
}

describe('v6.0 M5：三席选角', () => {
  it('连续 5 场、每场 2 人：出场分布均衡（3–4 次）', () => {
    let candidates = BASE;
    const distribution = new Map<string, number>();
    for (let show = 0; show < 5; show += 1) {
      const selected = selectShowCast(candidates, { size: 2, seed: show });
      expect(selected).toHaveLength(2);
      for (const id of selected) distribution.set(id, (distribution.get(id) ?? 0) + 1);
      candidates = bumpCastCounts(candidates, selected);
    }
    expect(distribution.size).toBe(3);
    expect([...distribution.values()].every((count) => count >= 3 && count <= 4)).toBe(true);
  });

  it('关系更高者优先；同分由 seed 稳定打散', () => {
    const candidates: ShowCastCandidate[] = [
      { id: 'actor:a', recentCount: 0, relationship: 0 },
      { id: 'actor:b', recentCount: 0, relationship: 3 },
      { id: 'actor:c', recentCount: 0, relationship: 1 },
    ];
    expect(selectShowCast(candidates, { size: 1 })).toEqual(['actor:b']);
    expect(selectShowCast(candidates, { size: 2, seed: 7 })).toContain('actor:b');
    expect(selectShowCast(candidates, { size: 2, seed: 7 })).toEqual(
      selectShowCast(candidates, { size: 2, seed: 7 }),
    );
  });

  it('旧剧本回填 cast 并按台词轮流分配 actor', () => {
    const assigned = assignSceneCast(sceneOf(), ['actor:a', 'actor:b']);
    expect(assigned.schemaVersion).toBe(2);
    expect(assigned.showType).toBe('dialogue');
    expect(assigned.cast).toEqual(['actor:a', 'actor:b']);
    const lines = assigned.beats
      .filter((beat) => beat.cue.kind === 'line')
      .map((beat) => (beat.cue as { actor?: string }).actor);
    expect(lines).toEqual(['actor:a', 'actor:b']);
    const gesture = assigned.beats[1]!.cue as { actor?: string };
    expect(gesture.actor).toBe('actor:a');
    const prop = assigned.beats[3]!.cue as { actor?: string };
    expect(prop.actor).toBe('actor:a');
  });

  it('已有 cast 的剧本原样返回', () => {
    const scene = { ...sceneOf(), schemaVersion: 2, showType: 'dialogue' as const, cast: ['actor:x'] };
    expect(assignSceneCast(scene, ['actor:a'])).toBe(scene);
  });
});
