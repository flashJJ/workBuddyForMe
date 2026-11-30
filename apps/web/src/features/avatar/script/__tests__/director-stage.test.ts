import { describe, expect, it } from 'vitest';
import { sceneSchema, type Scene } from '@wbfm/shared/schemas';
import {
  ScriptDirector,
  type CueLogEntry,
  type CueSink,
  type ScriptContext,
} from '../director';

/** v6.0 M2：move / camera 已接线，不再被 Director 忽略。 */
function ctx(): ScriptContext {
  return {
    hour: 12,
    relationshipLevel: 'partner',
    mood: 'normal',
    emotionEnabled: true,
    linesEnabled: true,
    doNotDisturb: { enabled: true, startHour: 23, endHour: 6 },
    busy: false,
    sleeping: false,
    faceAway: false,
    random: () => 0.5,
  };
}

describe('ScriptDirector 舞台 cue（M2）', () => {
  it('move 与 camera 进入 sink，move 占 world 轨道、camera 占 camera 轨道', () => {
    const scene: Scene = sceneSchema.parse({
      id: 'stage.cues',
      priority: 1,
      schemaVersion: 2,
      beats: [
        { at: 0, cue: { kind: 'move', to: { slot: 'center' }, facing: 'camera' } },
        { at: 1000, cue: { kind: 'camera', preset: 'wide' } },
      ],
    });
    const executed: CueLogEntry[] = [];
    const sink: CueSink = { execute: (entry) => executed.push(entry) };
    const director = new ScriptDirector({ scenes: [scene], sink });

    expect(director.play('stage.cues', ctx())).toBe(true);
    expect(executed.map((entry) => entry.cue.kind)).toEqual(['move']);

    director.update(1000);
    expect(executed.map((entry) => entry.cue.kind)).toEqual(['move', 'camera']);
    expect(executed[0]?.track).toBe('world');
    expect(executed[1]?.track).toBe('camera');
  });

  it('v6.1：sound cue 默认忽略，allowSound 时进入 sink 并走 voice 轨', () => {
    const scene: Scene = sceneSchema.parse({
      id: 'stage.bgm',
      priority: 1,
      schemaVersion: 2,
      beats: [{ at: 0, cue: { kind: 'sound', sound: 'bgm:theme-warm', volume: 0.3 } }],
    });

    const ignored: CueLogEntry[] = [];
    new ScriptDirector({ scenes: [scene], sink: { execute: (entry) => ignored.push(entry) } })
      .play('stage.bgm', ctx());
    expect(ignored).toHaveLength(0);

    const played: CueLogEntry[] = [];
    new ScriptDirector({
      scenes: [scene],
      sink: { execute: (entry) => played.push(entry) },
      allowSound: true,
    }).play('stage.bgm', ctx());
    expect(played.map((entry) => entry.cue.kind)).toEqual(['sound']);
    expect(played[0]?.track).toBe('voice');
  });
});
