import { describe, expect, it } from 'vitest';
import type { Beat, Cue, Scene } from '@wbfm/shared/schemas';
import { validateScene } from '../validate';

function scene(id: string, beats: Beat[]): Scene {
  return { id, triggers: [], priority: 2, cooldownMs: 0, interrupt: 'all', beats };
}

function cue(value: unknown): Cue {
  return value as Cue;
}

describe('剧本白名单校验（move / sequence 降级 / 空场景）', () => {
  it('M2：move 坐标超出可行走区域被剔除，槽位与镜头保留', () => {
    const result = validateScene(
      scene('move.scene', [
        { at: 0, cue: cue({ kind: 'move', to: { slot: 'left' } }) },
        { at: 1, cue: cue({ kind: 'move', to: { x: 3.2, z: 0 } }) },
        { at: 2, cue: cue({ kind: 'camera', preset: 'wide' }) },
      ]),
    );
    expect(result.scene.beats).toHaveLength(2);
    expect(result.dropped.join('\n')).toContain('走位目标越界');
  });

  it('T1.5：sequence 个别步骤缺失时降级为剩余首步并记录原因', () => {
    const result = validateScene(
      scene('recover.scene', [
        {
          at: 0,
          cue: cue({
            kind: 'sequence',
            steps: [
              { at: 0, motion: 'motion.missing' },
              { at: 100, gesture: 'nod' },
              { at: 200, pose: 'stand' },
            ],
            totalMs: 800,
          }),
        },
      ]),
    );
    const sequence = result.scene.beats[0]?.cue;
    expect(sequence?.kind).toBe('sequence');
    if (sequence?.kind === 'sequence') {
      expect(sequence.steps.map((step) => step.gesture ?? step.pose)).toEqual(['nod', 'stand']);
    }
    expect(result.dropped.join('\n')).toContain('steps[0]');
    expect(result.dropped.join('\n')).toContain('motion.missing');
  });

  it('清洗后没有合法 beat 时记录原因', () => {
    const result = validateScene(
      scene('empty.scene', [
        { at: 0, cue: cue({ kind: 'behavior', behavior: 'behavior.missing' }) },
      ]),
    );
    expect(result.scene.beats).toHaveLength(0);
    expect(result.dropped.join('\n')).toContain('无合法 beat');
  });
});
