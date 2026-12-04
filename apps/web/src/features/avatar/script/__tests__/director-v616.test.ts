import { describe, expect, it } from 'vitest';
import { sceneSchema } from '@wbfm/shared/schemas';
import {
  ScriptDirector,
  type CueLogEntry,
  type CueSink,
  type ScriptContext,
} from '../director';

/** v6.16 M0：导演轨道在单时钟里的触发顺序（拆分守行数门禁） */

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

function createSink(): { sink: CueSink; executed: CueLogEntry[] } {
  const executed: CueLogEntry[] = [];
  return {
    executed,
    sink: {
      execute: (entry) => executed.push(entry),
      end: () => undefined,
    },
  };
}

describe('v6.16 M0：导演轨道运行时', () => {
  it('按时间触发 camera/sound，同 at 时 beats 先执行', () => {
    const { sink, executed } = createSink();
    const scene = sceneSchema.parse({
      id: 'directed',
      schemaVersion: 2,
      beats: [
        { at: 0, cue: { kind: 'gesture', gesture: 'nod' } },
        { at: 2000, cue: { kind: 'gesture', gesture: 'tilt' } },
      ],
      director: {
        camera: [{ at: 0, preset: 'medium' }],
        audio: [{ at: 1000, sound: 'bgm:theme-calm', volume: 0.2 }],
      },
    });
    const director = new ScriptDirector({ scenes: [scene], sink, allowSound: true });

    expect(director.play('directed', ctx())).toBe(true);
    expect(executed.map((entry) => entry.cue.kind)).toEqual(['gesture', 'camera']);

    director.update(1000);
    expect(executed[2]?.cue).toMatchObject({ kind: 'sound', sound: 'bgm:theme-calm' });

    director.update(1000);
    expect(executed.map((entry) => entry.cue.kind)).toEqual([
      'gesture',
      'camera',
      'sound',
      'gesture',
    ]);
  });

  it('旧剧本没有导演轨道时时间轴不变', () => {
    const { sink, executed } = createSink();
    const scene = sceneSchema.parse({
      id: 'legacy',
      beats: [
        { at: 0, cue: { kind: 'gesture', gesture: 'nod' } },
        { at: 1000, cue: { kind: 'gesture', gesture: 'tilt' } },
      ],
    });
    const director = new ScriptDirector({ scenes: [scene], sink });

    expect(director.play('legacy', ctx())).toBe(true);
    expect(executed.map((entry) => entry.cue.kind)).toEqual(['gesture']);
    director.update(1000);
    expect(executed.map((entry) => entry.cue.kind)).toEqual(['gesture', 'gesture']);
  });
});
