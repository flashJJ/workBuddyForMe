import { describe, expect, it } from 'vitest';
import { sceneSchema, type Scene } from '@wbfm/shared/schemas';
import { ScriptDirector, type CueSink, type ScriptContext } from '../director';
import { cancelThreshold } from '../sink/contracts';

function ctx(): ScriptContext {
  return {
    hour: 12, relationshipLevel: 'partner', mood: 'normal', emotionEnabled: true,
    linesEnabled: true, doNotDisturb: { enabled: true, startHour: 23, endHour: 6 },
    busy: false, sleeping: false, faceAway: false, random: () => 0.5,
  };
}

function heldScene(id: string, priority: number): Scene {
  return sceneSchema.parse({
    id, priority,
    beats: [
      { at: 0, cue: { kind: 'gesture', gesture: 'nod' } },
      { at: 1000, cue: { kind: 'gesture', gesture: 'tilt' } },
    ],
  });
}

function setup(scenes: Scene[]) {
  const executed: string[] = [];
  const ended: string[] = [];
  const sink: CueSink = {
    execute: (entry) => { executed.push(entry.sceneId); },
    end: (id, reason) => { ended.push(`${id}:${reason}`); },
  };
  const director = new ScriptDirector({ scenes, sink });
  return { director, executed, ended };
}

describe('ScriptDirector cancel pending queue', () => {
  it('voice 清理 P2 active 与 pending，update 后不会重启', () => {
    const { director, executed, ended } = setup([heldScene('first', 2), heldScene('second', 2)]);
    director.play('first', ctx());
    director.play('second', ctx());
    director.cancel('voice');
    director.update(1000);
    expect(ended).toEqual(['first:cancel']);
    expect(executed).toEqual(['first']);
  });

  it.each([
    { reason: 'drag', priority: 0, retained: true },
    { reason: 'drag', priority: 1, retained: false },
    { reason: 'voice', priority: 1, retained: true },
    { reason: 'voice', priority: 2, retained: false },
  ] as const)('$reason 对 P$priority active/pending 的保留与清理一致', ({ reason, priority, retained }) => {
    const { director, executed, ended } = setup([
      heldScene('first', priority), heldScene('second', priority),
    ]);
    director.play('first', ctx());
    director.play('second', ctx());
    director.cancel(reason);
    if (retained) {
      expect(ended).toEqual([]);
      expect(director.getActive().map((item) => item.sceneId)).toEqual(['first']);
    } else {
      expect(ended).toEqual(['first:cancel']);
      expect(director.getActive()).toEqual([]);
    }
    director.update(1000);
    expect(executed.filter((id) => id === 'second')).toHaveLength(retained ? 1 : 0);
  });
});
