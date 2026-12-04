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

function createSink(): { sink: CueSink; executed: CueLogEntry[]; acts: string[] } {
  const executed: CueLogEntry[] = [];
  const acts: string[] = [];
  return {
    executed,
    acts,
    sink: {
      execute: (entry) => executed.push(entry),
      end: () => undefined,
      act: (act) => acts.push(act.id),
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

  it('v6.16 M1：多幕按时间进入，幕先于同刻 cue', () => {
    const { sink, executed, acts } = createSink();
    const scene = sceneSchema.parse({
      id: 'multi-act',
      schemaVersion: 2,
      acts: [
        { id: 'act.opening', at: 0 },
        { id: 'act.visit', at: 1000 },
      ],
      beats: [
        { at: 0, cue: { kind: 'gesture', gesture: 'nod' } },
        { at: 1000, cue: { kind: 'gesture', gesture: 'tilt' } },
        { at: 2000, cue: { kind: 'gesture', gesture: 'nod' } },
      ],
    });
    const director = new ScriptDirector({ scenes: [scene], sink });

    expect(director.play('multi-act', ctx())).toBe(true);
    expect(acts).toEqual(['act.opening']);
    expect(executed.map((entry) => entry.beatAt)).toEqual([0]);

    director.update(1000);
    expect(acts).toEqual(['act.opening', 'act.visit']);
    expect(executed.map((entry) => entry.beatAt)).toEqual([0, 1000]);

    director.update(1000);
    expect(executed.map((entry) => entry.beatAt)).toEqual([0, 1000, 2000]);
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

  it('B-102：同 at 的多条 beat 整组先于导演轨道，不再被逐条穿插', () => {
    const { sink, executed } = createSink();
    const scene = sceneSchema.parse({
      id: 'same-at',
      schemaVersion: 2,
      beats: [
        { at: 0, cue: { kind: 'gesture', gesture: 'nod' } },
        { at: 0, cue: { kind: 'gesture', gesture: 'tilt' } },
        { at: 0, cue: { kind: 'gesture', gesture: 'glanceLeft' } },
      ],
      director: {
        camera: [{ at: 0, preset: 'medium' }],
        audio: [{ at: 0, sound: 'bgm:theme-calm' }],
      },
    });
    const director = new ScriptDirector({ scenes: [scene], sink, allowSound: true });

    expect(director.play('same-at', ctx())).toBe(true);
    expect(executed.map((entry) => entry.cue.kind)).toEqual([
      'gesture',
      'gesture',
      'gesture',
      'camera',
      'sound',
    ]);
  });

  it('B-103：排队后再启动的场景仍带导演轨道，不丢 camera', () => {
    const { sink, executed } = createSink();
    // a 占用 body 轨道 5s，b 同优先级被排队；a 结束后 b 才启动
    const a = sceneSchema.parse({
      id: 'a',
      schemaVersion: 2,
      beats: [{ at: 5000, cue: { kind: 'gesture', gesture: 'nod' } }],
    });
    const b = sceneSchema.parse({
      id: 'b',
      schemaVersion: 2,
      beats: [{ at: 0, cue: { kind: 'gesture', gesture: 'tilt' } }],
      director: { camera: [{ at: 0, preset: 'wide' }] },
    });
    const director = new ScriptDirector({ scenes: [a, b], sink, allowSound: true });

    expect(director.play('a', ctx())).toBe(true);
    expect(director.play('b', ctx())).toBe(true);
    director.update(6000);

    expect(executed.map((entry) => `${entry.sceneId}:${entry.cue.kind}`)).toEqual([
      'a:gesture',
      'b:gesture',
      'b:camera',
    ]);
  });
});
