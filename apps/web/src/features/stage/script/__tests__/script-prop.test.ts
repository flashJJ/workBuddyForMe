import { describe, expect, it } from 'vitest';
import type { PropCue } from '@wbfm/shared/schemas';
import { buildScriptCast } from '../script-cast';
import { resolvePropCue } from '../script-prop';

const cast = buildScriptCast(['actor:xuetuan', 'actor:rankaluli']);

function cue(partial: Omit<PropCue, 'kind'>): PropCue {
  return { kind: 'prop', ...partial };
}

describe('v6.1 L1：道具 cue → 槽位指令', () => {
  it('hold 带 pair 时同时要求承托件，派给持有者', () => {
    const ops = resolvePropCue(
      cue({ prop: 'teacup', action: 'hold', actor: 'actor:xuetuan', pair: { base: 'table', on: 'teacup' } }),
      cast,
    );
    expect(ops).toEqual([
      { slot: 'center', cue: { action: 'attach', prop: 'teacup', base: 'table' } },
    ]);
  });

  it('give 拆成施予者卸下 + 接收者挂上', () => {
    const ops = resolvePropCue(
      cue({ prop: 'teacup', action: 'give', actor: 'actor:xuetuan', target: 'actor:rankaluli' }),
      cast,
    );
    expect(ops).toEqual([
      { slot: 'center', cue: { action: 'detach', prop: 'teacup' } },
      { slot: 'left', cue: { action: 'attach', prop: 'teacup' } },
    ]);
  });

  it('give 给自己时只挂不卸', () => {
    const ops = resolvePropCue(
      cue({ prop: 'microphone', action: 'give', actor: 'actor:xuetuan', target: 'actor:xuetuan' }),
      cast,
    );
    expect(ops).toEqual([{ slot: 'center', cue: { action: 'attach', prop: 'microphone' } }]);
  });

  it('sit/stand 走独立座椅通道且不改变共享道具计划', () => {
    expect(resolvePropCue(cue({ prop: 'chair', action: 'sit' }), cast)).toEqual([
      { slot: 'center', cue: { action: 'sit', prop: 'chair', seat: true } },
    ]);
    expect(resolvePropCue(cue({ prop: 'chair', action: 'stand' }), cast)).toEqual([
      { slot: 'center', cue: { action: 'stand', prop: 'chair', seat: true } },
    ]);
  });

  it('show/hide/use/put-away 映射到场景与手持通道', () => {
    expect(resolvePropCue(cue({ prop: 'table', action: 'show' }), cast)).toEqual([
      { slot: 'center', cue: { action: 'show', prop: 'table' } },
    ]);
    expect(resolvePropCue(cue({ prop: 'table', action: 'hide', actor: 'actor:xuetuan' }), cast)).toEqual([
      { slot: 'center', cue: { action: 'hide', prop: 'table' } },
    ]);
    expect(resolvePropCue(cue({ prop: 'microphone', action: 'use', actor: 'actor:xuetuan' }), cast)).toEqual([
      { slot: 'center', cue: { action: 'use', prop: 'microphone', base: undefined } },
    ]);
    expect(
      resolvePropCue(cue({ prop: 'microphone', action: 'put-away', actor: 'actor:xuetuan' }), cast),
    ).toEqual([{ slot: 'center', cue: { action: 'detach', prop: 'microphone' } }]);
  });
});
