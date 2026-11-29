import { describe, expect, it } from 'vitest';
import { sceneSchema, type Scene } from '@wbfm/shared/schemas';
import {
  ScriptDirector,
  type CueLogEntry,
  type CueSink,
  type ScriptContext,
} from '../director';

/** v6.0 M1：sequence 按 at 展开为单时钟上的身体 cue，并支持打断。 */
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

function scene(): Scene {
  return sceneSchema.parse({
    id: 'seq.eight',
    priority: 1,
    schemaVersion: 2,
    beats: [
      {
        at: 0,
        cue: {
          kind: 'sequence',
          steps: [
            { at: 0, gesture: 'nod' },
            { at: 1000, pose: 'pose.wave-raised' },
            { at: 2000, gesture: 'tilt' },
            { at: 3000, pose: 'pose.bow' },
            { at: 4000, gesture: 'glanceLeft' },
            { at: 5000, gesture: 'glanceRight' },
            { at: 6000, pose: 'pose.chin-rest' },
            { at: 7000, motion: 'motion.bow', fadeMs: 120 },
          ],
          totalMs: 8000,
        },
      },
    ],
  });
}

describe('ScriptDirector sequence 调度（M1 T1.1）', () => {
  it('8 步按 at 依次执行，不把 sequence 本身交给 sink', () => {
    const executed: CueLogEntry[] = [];
    const sink: CueSink = { execute: (entry) => executed.push(entry) };
    const director = new ScriptDirector({ scenes: [scene()], sink });

    expect(director.play('seq.eight', ctx())).toBe(true);
    expect(executed.map((entry) => entry.beatAt)).toEqual([0]);
    director.update(999);
    expect(executed.map((entry) => entry.beatAt)).toEqual([0]);
    director.update(1);
    expect(executed.map((entry) => entry.beatAt)).toEqual([0, 1000]);
    director.update(1999);
    expect(executed.map((entry) => entry.beatAt)).toEqual([0, 1000, 2000]);
    director.update(1);
    expect(executed.map((entry) => entry.beatAt)).toEqual([0, 1000, 2000, 3000]);
    expect(executed.every((entry) => entry.cue.kind !== 'sequence')).toBe(true);
  });

  it('中途打断后不再执行剩余步骤，并回调 end(cancel)', () => {
    const executed: CueLogEntry[] = [];
    const ended: string[] = [];
    const sink: CueSink = {
      execute: (entry) => executed.push(entry),
      end: (sceneId, reason) => ended.push(`${sceneId}:${reason}`),
    };
    const director = new ScriptDirector({ scenes: [scene()], sink });

    director.play('seq.eight', ctx());
    director.update(3500);
    expect(executed).toHaveLength(4);
    director.cancel('drag');
    expect(ended).toEqual(['seq.eight:cancel']);

    director.update(10_000);
    expect(executed).toHaveLength(4);
    expect(director.getActive()).toHaveLength(0);
  });
});
