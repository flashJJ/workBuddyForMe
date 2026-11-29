import { describe, expect, it } from 'vitest';
import type { Beat, Cue, Scene } from '@wbfm/shared/schemas';
import { validateScene } from './validate';

function scene(id: string, beats: Beat[]): Scene {
  return { id, triggers: [], priority: 2, cooldownMs: 0, interrupt: 'all', beats };
}

function cue(value: unknown): Cue {
  return value as Cue;
}

describe('v6.0 M3：道具组合与预算校验', () => {
  it('pair 需要白名单组合；单场道具超过 4 件被剔除', () => {
    const pair = validateScene(
      scene('pair.scene', [
        {
          at: 0,
          cue: cue({
            kind: 'prop',
            prop: 'teacup',
            action: 'hold',
            pair: { base: 'table', on: 'teacup' },
          }),
        },
        {
          at: 1,
          cue: cue({
            kind: 'prop',
            prop: 'book',
            action: 'hold',
            pair: { base: 'table', on: 'book' },
          }),
        },
      ]),
    );
    expect(pair.scene.beats).toHaveLength(1);
    expect(pair.dropped.join('\n')).toContain('不允许的道具组合 table+book');

    const budget = validateScene(
      scene('budget.scene', [
        { at: 0, cue: cue({ kind: 'prop', prop: 'teacup', action: 'attach' }) },
        { at: 1, cue: cue({ kind: 'prop', prop: 'bowl', action: 'attach' }) },
        { at: 2, cue: cue({ kind: 'prop', prop: 'book', action: 'attach' }) },
        { at: 3, cue: cue({ kind: 'prop', prop: 'phone', action: 'attach' }) },
        { at: 4, cue: cue({ kind: 'prop', prop: 'flower', action: 'attach' }) },
      ]),
    );
    expect(budget.scene.beats).toHaveLength(4);
    expect(budget.dropped.join('\n')).toContain('单场道具超过 4 件');
  });
});
