import { describe, expect, it } from 'vitest';
import { sceneSchema, type Scene } from '@wbfm/shared/schemas';
import { ScriptDirector, type ScriptContext } from '../director';
import { createScenePlayIntentScope, intentForCue } from '../intent/cue-intents';

const ctx: ScriptContext = {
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

function scene(id: string, cues: Array<Record<string, unknown>>): Scene {
  return sceneSchema.parse({
    id,
    priority: 2,
    cooldownMs: 0,
    beats: cues.map((cue, at) => ({ at: at * 1000, cue })),
  });
}

describe('ScriptDirector cue Intent 生产关联', () => {
  it('sink 收到已映射 envelope，active 与 trace 共享本次 play 关联', () => {
    const received: Array<{ kind: string; intentId?: string; activityId?: string }> = [];
    const director = new ScriptDirector({
      scenes: [scene('cue.intent', [
        { kind: 'expression', tag: 'joy' },
        { kind: 'line', pool: 'ambient' },
      ])],
      sink: {
        execute: (_entry, _random, intent) => {
          if (intent) received.push({
            kind: intent.intent.kind,
            intentId: intent.intent.intentId,
            activityId: intent.intent.activityId,
          });
        },
      },
    });
    expect(director.play('cue.intent', ctx)).toBe(true);
    const active = director.getActive()[0]!;
    expect(active).toMatchObject({ sceneId: 'cue.intent', intentId: expect.any(String) });
    expect(active.scenePlayId).not.toBe(active.activityId);
    director.update(1000);
    const trace = director.getIntentTrace();
    expect(received.map((item) => item.kind)).toEqual(['expression', 'line']);
    expect(trace).toHaveLength(2);
    expect(trace.map((item) => [item.beatAt, item.intentId, item.channels])).toEqual([
      [0, `${active.intentId}:cue:0`, ['face']],
      [1000, `${active.intentId}:cue:1`, ['subtitle']],
    ]);
    expect(trace.every((item) => item.activityId === active.activityId)).toBe(true);
    expect(JSON.stringify(trace)).not.toContain('ambient');
  });

  it('被门控/M0 忽略 cue 不生成 trace；sink 抛错仍保留已进入执行链的关联', () => {
    const gated = new ScriptDirector({
      scenes: [scene('cue.gated', [{ kind: 'line', pool: 'ambient' }])],
      sink: { execute: () => undefined },
    });
    expect(gated.play('cue.gated', { ...ctx, linesEnabled: false })).toBe(true);
    expect(gated.getIntentTrace()).toEqual([]);

    const ignored = new ScriptDirector({
      scenes: [scene('cue.ignored', [{ kind: 'effect', effect: 'flash' }])],
      sink: { execute: () => undefined },
    });
    expect(ignored.play('cue.ignored', ctx)).toBe(true);
    expect(ignored.getIntentTrace()).toEqual([]);

    const throwing = new ScriptDirector({
      scenes: [scene('cue.throw', [{ kind: 'expression', tag: 'joy' }])],
      sink: { execute: () => { throw new Error('boom'); } },
    });
    expect(() => throwing.play('cue.throw', ctx)).toThrow('boom');
    expect(throwing.getIntentTrace()).toHaveLength(1);
  });

  it('sink 内重入 dispose 清空轨迹，返回后不补写', () => {
    const director: ScriptDirector = new ScriptDirector({
      scenes: [scene('cue.dispose', [{ kind: 'expression', tag: 'joy' }])],
      sink: { execute: () => director.dispose() },
    });
    director.play('cue.dispose', ctx);
    expect(director.getIntentTrace()).toEqual([]);
  });

  it('同一 scene 再次实际播放使用新 playSerial', () => {
    const director = new ScriptDirector({
      scenes: [scene('cue.replay', [
        { kind: 'gesture', gesture: 'nod' },
        { kind: 'gesture', gesture: 'tilt' },
      ])],
      sink: { execute: () => undefined },
    });
    expect(director.play('cue.replay', ctx)).toBe(true);
    const first = director.getActive()[0]!;
    director.cancel('drag');
    expect(director.play('cue.replay', ctx)).toBe(true);
    const second = director.getActive()[0]!;
    expect(second.scenePlayId).not.toBe(first.scenePlayId);
    expect(second.intentId).not.toBe(first.intentId);
  });

  it('finish/complete/cancel/preempt 的 sink.end 均带本次 activityId', () => {
    const ended: Array<string | undefined> = [];
    const director = new ScriptDirector({
      scenes: [scene('cue.end', [
        { kind: 'gesture', gesture: 'nod' },
        { kind: 'gesture', gesture: 'tilt' },
      ])],
      sink: {
        execute: () => undefined,
        end: (_scene, _reason, activityId) => ended.push(activityId),
      },
    });
    expect(director.play('cue.end', ctx)).toBe(true);
    const firstActivity = director.getActive()[0]?.activityId;
    director.cancel('drag');
    expect(ended).toEqual([firstActivity]);
    expect(director.play('cue.end', ctx)).toBe(true);
    const secondActivity = director.getActive()[0]?.activityId;
    director.dispose();
    expect(ended).toEqual([firstActivity, secondActivity]);
    expect(firstActivity).not.toBe(secondActivity);
  });

  it('ID 辅助函数对超长内部 scene 标识做稳定截断', () => {
    const scope = createScenePlayIntentScope('x'.repeat(200), 1);
    expect(scope.scenePlayId.length).toBeLessThanOrEqual(80);
    expect(scope.intentId.length).toBeLessThanOrEqual(80);
    expect(scope.activityId.length).toBeLessThanOrEqual(80);
    const entry = {
      sceneId: 'x', at: 0, beatAt: 0, track: 'body' as const,
      cue: { kind: 'gesture', gesture: 'nod' } as never,
    };
    const intent = intentForCue(entry, 0, scope, 0)?.intent;
    expect(intent?.intentId.length).toBeLessThanOrEqual(80);
  });
});
