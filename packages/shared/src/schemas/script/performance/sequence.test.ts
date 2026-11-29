import { describe, expect, it } from 'vitest';
import type { SequenceCue } from '../cues';
import { expandSequence } from './sequence';

describe('expandSequence（M1 动作段落展开）', () => {
  it('按步骤顺序展开，wait 步骤只占时间', () => {
    const sequence: SequenceCue = {
      kind: 'sequence',
      steps: [
        { at: 0, motion: 'motion.bow' },
        { at: 1200, wait: 400 },
        { at: 1600, pose: 'pose.chin-rest', fadeMs: 200 },
        { at: 2800, gesture: 'nod', intensity: 0.8 },
      ],
      totalMs: 3600,
    };
    const steps = expandSequence(sequence, 1000);
    expect(steps.map((step) => step.at)).toEqual([1000, 2600, 3800]);
    expect(steps[0]?.cue).toMatchObject({ kind: 'motion', motion: 'motion.bow' });
    expect(steps[1]?.cue).toMatchObject({ kind: 'pose', preset: 'pose.chin-rest', fadeMs: 200 });
    expect(steps[2]?.cue).toMatchObject({ kind: 'gesture', gesture: 'nod', intensity: 0.8 });
  });

  it('动作步骤保留方向与 fade；空步骤不产生 cue', () => {
    const steps = expandSequence({
      kind: 'sequence',
      steps: [
        { at: 0, motion: 'motion.point', direction: 'left', fadeMs: 120 },
        { at: 500, wait: 100 },
        { at: 900, behavior: 'behavior.bow' },
      ],
      totalMs: 1600,
    });
    expect(steps).toHaveLength(2);
    expect(steps[0]?.cue).toMatchObject({
      kind: 'motion',
      motion: 'motion.point',
      direction: 'left',
      fadeMs: 120,
    });
    expect(steps[1]?.cue).toMatchObject({ kind: 'behavior', behavior: 'behavior.bow' });
  });
});
