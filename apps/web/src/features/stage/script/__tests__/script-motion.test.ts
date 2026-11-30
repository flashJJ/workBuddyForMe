import { describe, expect, it } from 'vitest';
import type { Cue } from '@wbfm/shared/schemas';
import { resolveScriptMotion } from '../script-motion';

function cue(value: Cue): Cue {
  return value;
}

describe('v6.0 M5：剧本 cue → 舞台动作', () => {
  it('手势映射到安全头部动作', () => {
    expect(resolveScriptMotion(cue({ kind: 'gesture', gesture: 'nod' }))).toMatchObject({
      cue: { kind: 'motion', id: 'motion.nod' },
      degraded: null,
    });
    expect(resolveScriptMotion(cue({ kind: 'gesture', gesture: 'tilt' })).cue).toMatchObject({
      id: 'motion.tilt',
    });
  });

  it('白名单动作直接上台，未知动作计入降级', () => {
    expect(resolveScriptMotion(cue({ kind: 'motion', motion: 'motion.clap' })).cue).toMatchObject({
      kind: 'motion',
      id: 'motion.clap',
    });
    expect(resolveScriptMotion(cue({ kind: 'motion', motion: 'motion.shy' }))).toMatchObject({
      cue: { kind: 'motion', id: 'motion.shy' },
      degraded: null,
    });
    const unknown = resolveScriptMotion(cue({ kind: 'motion', motion: 'motion.side-stretch' }));
    expect(unknown.cue).toBeNull();
    expect(unknown.degraded).toBe('motion.side-stretch');
  });

  it('行为仅放行鞠躬；pose 没有舞台对应，降级但不抛错', () => {
    expect(resolveScriptMotion(cue({ kind: 'behavior', behavior: 'behavior.bow' })).cue).toMatchObject({
      kind: 'behavior',
      id: 'behavior.bow',
    });
    expect(resolveScriptMotion(cue({ kind: 'behavior', behavior: 'behavior.sleep' })).degraded).toBe(
      'behavior.sleep',
    );
    expect(resolveScriptMotion(cue({ kind: 'pose', preset: 'pose.wave' })).degraded).toBe(
      'pose.wave',
    );
  });
});
