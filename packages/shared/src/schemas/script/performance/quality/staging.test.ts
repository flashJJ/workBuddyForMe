import { describe, expect, it } from 'vitest';
import { sceneSchema } from '../../scene';
import { scoreShowStaging, stripSceneActs, STAGING_SCORE_LIMITS } from './staging';

function sceneOf(input: unknown) {
  return sceneSchema.parse(input);
}

describe('v6.16 M2：演出编排评分', () => {
  it('完整场景得高分：时长、台词、镜头齐全', () => {
    const scene = sceneOf({
      id: 'gen.good',
      schemaVersion: 2,
      cast: ['actor:xuetuan'],
      beats: [
        { at: 0, cue: { kind: 'line', pool: 'ambient' } },
        { at: 30_000, cue: { kind: 'line', pool: 'ambient' } },
        { at: 60_000, cue: { kind: 'line', pool: 'ambient' } },
        { at: 90_000, cue: { kind: 'gesture', gesture: 'nod' } },
      ],
      director: {
        camera: [
          { at: 0, preset: 'wide' },
          { at: 30_000, preset: 'medium' },
          { at: 60_000, preset: 'close', target: 'actor:xuetuan' },
        ],
      },
    });
    const staging = scoreShowStaging(scene);
    expect(staging.score).toBe(100);
    expect(staging.issues).toEqual([]);
    expect(staging.meets).toEqual({
      duration: true,
      lines: true,
      camera: true,
      guests: true,
      degrade: true,
      acts: true,
    });
  });

  it('台词不足/无镜头扣分，低于拒绝线', () => {
    const scene = sceneOf({
      id: 'gen.weak',
      schemaVersion: 2,
      beats: [
        { at: 0, cue: { kind: 'gesture', gesture: 'nod' } },
        { at: 90_000, cue: { kind: 'gesture', gesture: 'tilt' } },
      ],
    });
    const staging = scoreShowStaging(scene);
    expect(staging.score).toBe(50);
    expect(staging.score).toBeLessThan(STAGING_SCORE_LIMITS.rejectBelow);
    expect(staging.issues).toEqual(expect.arrayContaining(['lines:0', 'camera:none']));
  });

  it('偏低分多幕可降级为单幕；降级保留 beats/导演轨道', () => {
    const scene = sceneOf({
      id: 'gen.multi',
      schemaVersion: 2,
      showType: 'dialogue',
      cast: ['actor:xuetuan', 'guest:neighbor'],
      guests: [{ id: 'neighbor', model: 'vrm:builtin:feibi', entranceAt: 0, exitAt: 80_000 }],
      acts: [
        { id: 'act.a', at: 0 },
        { id: 'act.b', at: 40_000 },
      ],
      beats: [
        { at: 0, cue: { kind: 'line', pool: 'ambient' } },
        { at: 1000, cue: { kind: 'line', pool: 'ambient' } },
        { at: 2000, cue: { kind: 'prop', prop: 'teacup', action: 'attach' } },
        { at: 3000, cue: { kind: 'gesture', gesture: 'nod' } },
        { at: 4000, cue: { kind: 'gesture', gesture: 'tilt', actor: 'guest:neighbor' } },
        { at: 5000, cue: { kind: 'gesture', gesture: 'nod' } },
        { at: 6000, cue: { kind: 'gesture', gesture: 'tilt' } },
        { at: 7000, cue: { kind: 'gesture', gesture: 'nod' } },
        { at: 8000, cue: { kind: 'gesture', gesture: 'tilt' } },
        { at: 90_000, cue: { kind: 'gesture', gesture: 'nod' } },
      ],
      director: { camera: [{ at: 0, preset: 'wide' }] },
    });
    const staging = scoreShowStaging(scene);
    expect(staging.score).toBeGreaterThanOrEqual(STAGING_SCORE_LIMITS.rejectBelow);
    expect(staging.score).toBeLessThan(STAGING_SCORE_LIMITS.singleActBelow);
    expect(staging.meets.lines).toBe(false);
    expect(staging.meets.guests).toBe(true);

    const single = stripSceneActs(scene);
    expect(single.acts).toBeUndefined();
    expect(single.beats).toBe(scene.beats);
    expect(single.director).toBe(scene.director);
  });
});
