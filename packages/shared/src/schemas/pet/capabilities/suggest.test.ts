import { describe, expect, it } from 'vitest';
import { closestIds, suggestCapabilityIds } from './suggest';
import { buildPetCapabilityManifest } from './build';

const MANIFEST = buildPetCapabilityManifest({
  motions: [
    { id: 'motion.wave', durationMs: 2_000 },
    { id: 'motion.walk', durationMs: 3_000 },
    { id: 'motion.jump', durationMs: 1_000 },
  ],
  poses: ['pose.bow', 'pose.think'],
  props: [{ id: 'teacup', kind: 'hand' }],
  scenes: [],
  stage: {
    camera: ['wide', 'close'],
    lighting: ['warm'],
    slots: ['left', 'center'],
    defaultMoveDurationMs: 1_200,
  },
});

describe('v6.3 M3b：未知 id 候选', () => {
  it('包含关系优先，最多 3 个，且排除自身', () => {
    const motions = closestIds(['motion.wave', 'motion.walk', 'motion.jump'], 'wav');
    expect(motions[0]).toBe('motion.wave');
    expect(motions).toHaveLength(3);
    const all = closestIds(['alpha', 'alphabet', 'beta', 'gamma'], 'alpha', 3);
    expect(all).toHaveLength(3);
    expect(all).not.toContain('alpha');
    expect(all[0]).toBe('alphabet');
  });

  it('按 kind 从清单分组取候选', () => {
    const suggestions = suggestCapabilityIds(MANIFEST, [
      { kind: 'motion', id: 'wav' },
      { kind: 'slot', id: 'centr' },
      { kind: 'prop', id: 'teacup' },
    ]);
    expect(suggestions).toHaveLength(2);
    expect(suggestions[0]).toMatchObject({ kind: 'motion', id: 'wav' });
    expect(suggestions[0]!.candidates[0]).toBe('motion.wave');
    expect(suggestions[1]).toMatchObject({ kind: 'slot', id: 'centr' });
    expect(suggestions[1]!.candidates[0]).toBe('center');
  });

  it('空清单 / 空查询返回空', () => {
    expect(closestIds([], 'x')).toEqual([]);
    expect(closestIds(['a'], '   ')).toEqual([]);
    expect(suggestCapabilityIds(MANIFEST, [])).toEqual([]);
  });
});
