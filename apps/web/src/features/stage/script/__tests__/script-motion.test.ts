import { describe, expect, it } from 'vitest';
import type { Cue } from '@wbfm/shared/schemas';
import { mergeDegradedCue, resolveScriptMotion } from '../script-motion';

function cue(value: Cue): Cue {
  return value;
}

describe('v6.0 M5：剧本 cue → 舞台动作', () => {
  it('手势映射到安全头部动作', () => {
    expect(resolveScriptMotion(cue({ kind: 'gesture', gesture: 'nod' }))).toMatchObject({
      cue: { kind: 'motion', id: 'motion.nod' },
      degraded: null,
      degradedKind: null,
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
    // dance 序列里的腿部/侧伸展动作也已放行
    expect(resolveScriptMotion(cue({ kind: 'motion', motion: 'motion.stomp' })).degraded).toBeNull();
    expect(resolveScriptMotion(cue({ kind: 'motion', motion: 'motion.side-stretch' })).degraded).toBeNull();
    const unknown = resolveScriptMotion(cue({ kind: 'motion', motion: 'motion.side-stretch-x' }));
    expect(unknown.cue).toBeNull();
    expect(unknown).toMatchObject({ degraded: 'motion.side-stretch-x', degradedKind: 'motion' });
  });

  it('procedural 别名规范化进同一白名单，direction 在动作与 VRMA 上只保留不伪造变体', () => {
    expect(resolveScriptMotion(cue({
      kind: 'motion', motion: 'procedural:motion.clap', fadeMs: 90, direction: 'left',
    }))).toEqual({
      cue: { kind: 'motion', id: 'motion.clap', fadeMs: 90, direction: 'left' },
      degraded: null, degradedKind: null,
    });
    expect(resolveScriptMotion(cue({ kind: 'motion', motion: 'procedural:motion.unknown' }))).toMatchObject({
      cue: null, degraded: 'motion.unknown', degradedKind: 'motion',
    });
    expect(resolveScriptMotion(cue({
      kind: 'motion', motion: 'vrma:stage-wave', loop: false, fadeMs: 120, direction: 'right',
    }))).toEqual({
      cue: { kind: 'vrma', id: 'vrma:stage-wave', fadeMs: 120, loop: false, direction: 'right' },
      degraded: null, degradedKind: null,
    });
    expect(resolveScriptMotion(cue({
      kind: 'motion', motion: 'procedural:motion.shy',
    })).cue).toEqual({ kind: 'motion', id: 'motion.shy', fadeMs: 160 });
  });

  it('v6.11 行为白名单扩容；状态类行为仍降级，pose 无舞台对应', () => {
    for (const behavior of [
      'behavior.bow',
      'behavior.hands-on-hips',
      'behavior.chin-rest',
      'behavior.hug',
      'behavior.yawn',
      'behavior.eat-rice',
      'behavior.work-focus',
      'behavior.wake',
      'behavior.scold-fat',
      'behavior.head-pat',
    ]) {
      expect(resolveScriptMotion(cue({ kind: 'behavior', behavior }))).toMatchObject({
        cue: { kind: 'behavior', id: behavior },
        degraded: null,
      });
    }
    expect(resolveScriptMotion(cue({ kind: 'behavior', behavior: 'behavior.sleep' }))).toMatchObject({
      degraded: 'behavior.sleep',
      degradedKind: 'behavior',
    });
    expect(resolveScriptMotion(cue({ kind: 'behavior', behavior: 'behavior.lifted' }))).toMatchObject({
      degraded: 'behavior.lifted',
      degradedKind: 'behavior',
    });
    expect(resolveScriptMotion(cue({ kind: 'pose', preset: 'pose.wave' }))).toMatchObject({
      degraded: 'pose.wave',
      degradedKind: 'pose',
    });
  });
});

describe('L2：降级清单累加', () => {
  it('同 kind + id 去重计数，保持首次出现顺序', () => {
    const first = mergeDegradedCue([], 'motion', 'motion.unknown');
    expect(first).toEqual([{ kind: 'motion', id: 'motion.unknown', count: 1 }]);
    const second = mergeDegradedCue(first, 'motion', 'motion.unknown');
    expect(second).toEqual([{ kind: 'motion', id: 'motion.unknown', count: 2 }]);
    const third = mergeDegradedCue(second, 'pose', 'pose.wave');
    expect(third.map((item) => `${item.kind}:${item.id}`)).toEqual([
      'motion:motion.unknown',
      'pose:pose.wave',
    ]);
  });
});
