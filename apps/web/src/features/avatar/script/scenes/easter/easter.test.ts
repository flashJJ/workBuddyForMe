import { describe, expect, it } from 'vitest';
import type { Cue } from '@wbfm/shared/schemas';
import { ScriptDirector, type CueLogEntry, type CueSink, type ScriptContext } from '../../director';
import { BUILT_IN_SCENES } from '../../scenes';

function ctx(over: Partial<ScriptContext> = {}): ScriptContext {
  return {
    hour: 14,
    relationshipLevel: 'partner',
    mood: 'normal',
    emotionEnabled: true,
    linesEnabled: true,
    doNotDisturb: { enabled: true, startHour: 23, endHour: 6 },
    busy: false,
    sleeping: false,
    faceAway: false,
    random: () => 0.5,
    ...over,
  };
}

function play(sceneId: string) {
  const executed: CueLogEntry[] = [];
  const sink: CueSink = { execute: (entry) => executed.push(entry), end: () => {} };
  const director = new ScriptDirector({ scenes: BUILT_IN_SCENES, sink });
  expect(director.play(sceneId, ctx())).toBe(true);
  const motion = executed
    .map((entry) => entry.cue)
    .filter((cue): cue is Extract<Cue, { kind: 'motion' }> => cue.kind === 'motion')
    .map((cue) => cue.motion);
  return { director, motion };
}

describe('v7.29 低频 BOOTH 候选彩蛋场戏', () => {
  it('7 条低频动作均挂到既有触摸触发并可播放对应 vrma:booth-r3-*', () => {
    const expected: Record<string, string> = {
      'easter.booth-spin': 'vrma:booth-r3-spin',
      'easter.booth-jump-clap': 'vrma:booth-r3-jump-clap',
      'easter.booth-shy-scratch': 'vrma:booth-r3-shy-scratch',
      'easter.booth-wave-both': 'vrma:booth-r3-wave-both',
      'easter.booth-look-around': 'vrma:booth-r3-look-around',
      'easter.booth-airplane01': 'vrma:booth-r3-airplane01',
      'easter.booth-airplane02': 'vrma:booth-r3-airplane02',
      'easter.self-tremble': 'vrma:self.emotion.tremble',
      'easter.self-ok': 'vrma:self.gesture.ok',
      'easter.self-count-fingers': 'vrma:self.gesture.count-fingers',
    };
    for (const [sceneId, motion] of Object.entries(expected)) {
      const { motion: motions } = play(sceneId);
      expect(motions).toEqual([motion]);
    }
  });

  it('head-longpress 彩蛋保留关系门槛（stranger 不触发）', () => {
    const executed: CueLogEntry[] = [];
    const sink: CueSink = { execute: (entry) => executed.push(entry), end: () => {} };
    const director = new ScriptDirector({ scenes: BUILT_IN_SCENES, sink });
    expect(director.play('easter.booth-shy-scratch', ctx({ relationshipLevel: 'stranger' }))).toBe(false);
    expect(executed).toEqual([]);
  });
});
