import { describe, expect, it } from 'vitest';
import { sceneSchema } from '../scene';
import {
  directorCues,
  directorMinDwellMs,
  sceneDirectorSchema,
  validateDirectorPlan,
  DIRECTOR_MAX_CAMERA_STEPS,
} from './director';

const baseScene = {
  id: 'gen.director',
  schemaVersion: 2,
  triggers: [],
  cast: ['actor:xuetuan'],
  beats: [
    { at: 0, cue: { kind: 'line', pool: 'ambient' } },
    { at: 60_000, cue: { kind: 'line', pool: 'ambient' } },
  ],
};

describe('v6.16 M0：导演轨道契约', () => {
  it('schema：close 必须有 target；camera 需升序；步数有上限', () => {
    expect(
      sceneDirectorSchema.safeParse({ camera: [{ at: 0, preset: 'close' }] }).success,
    ).toBe(false);
    expect(
      sceneDirectorSchema.safeParse({
        camera: [
          { at: 1000, preset: 'wide' },
          { at: 500, preset: 'medium' },
        ],
      }).success,
    ).toBe(false);

    const tooMany = Array.from({ length: DIRECTOR_MAX_CAMERA_STEPS + 1 }, (_, index) => ({
      at: index * 1000,
      preset: 'wide' as const,
    }));
    expect(sceneDirectorSchema.safeParse({ camera: tooMany }).success).toBe(false);
  });

  it('camera：最短停留 800ms，calm 抬到 1600ms', () => {
    expect(
      validateDirectorPlan({
        camera: [
          { at: 0, preset: 'wide' },
          { at: 500, preset: 'medium' },
        ],
      }),
    ).toEqual([{ track: 'camera', index: 1, reason: 'min-dwell' }]);

    // normal 下 1000ms 合法
    expect(
      validateDirectorPlan({
        camera: [
          { at: 0, preset: 'wide' },
          { at: 1000, preset: 'medium' },
        ],
      }),
    ).toEqual([]);

    expect(
      validateDirectorPlan({
        tempo: 'calm',
        camera: [
          { at: 0, preset: 'wide' },
          { at: 1000, preset: 'medium' },
        ],
      }),
    ).toEqual([{ track: 'camera', index: 1, reason: 'min-dwell' }]);
    expect(directorMinDwellMs('calm')).toBe(1600);
    expect(directorMinDwellMs()).toBe(800);
  });

  it('camera：单场切换上限 8 次', () => {
    const camera = Array.from({ length: 9 }, (_, index) => ({ at: index * 1000, preset: 'wide' as const }));
    const issues = validateDirectorPlan({ camera });
    expect(issues).toContainEqual({ track: 'camera', index: 8, reason: 'max-switches' });
  });

  it('cast 归属：camera.target 与 scale.actor 必须在 cast 内', () => {
    const issues = validateDirectorPlan(
      {
        camera: [{ at: 0, preset: 'close', target: 'actor:ghost' }],
        scale: [{ at: 0, actor: 'actor:ghost', to: 1.2 }],
      },
      { cast: ['actor:xuetuan'] },
    );
    expect(issues).toEqual([
      { track: 'camera', index: 0, reason: 'target:unknown:actor:ghost' },
      { track: 'scale', index: 0, reason: 'actor:unknown:actor:ghost' },
    ]);
  });

  it('audio：volume 越界与 showType 门禁', () => {
    expect(
      validateDirectorPlan({ audio: [{ at: 0, sound: 'bgm:theme-calm', volume: 1.2 }] }),
    ).toEqual([{ track: 'audio', index: 0, reason: 'volume:out-of-range:1.2' }]);

    expect(
      validateDirectorPlan(
        { audio: [{ at: 0, sound: 'bgm:theme-calm' }] },
        { showType: 'dialogue' },
      ),
    ).toEqual([{ track: 'audio', index: 0, reason: 'show-type:dialogue' }]);

    expect(
      validateDirectorPlan(
        { audio: [{ at: 0, sound: 'bgm:theme-calm' }] },
        { showType: 'song' },
      ),
    ).toEqual([]);
  });

  it('sceneSchema 拒绝违规导演轨道；合法轨道原样保留', () => {
    const bad = sceneSchema.safeParse({
      ...baseScene,
      director: { camera: [{ at: 0, preset: 'wide' }, { at: 100, preset: 'medium' }] },
    });
    expect(bad.success).toBe(false);

    const good = sceneSchema.safeParse({
      ...baseScene,
      director: {
        tempo: 'normal',
        camera: [{ at: 0, preset: 'wide' }],
        scale: [{ at: 10_000, actor: 'actor:xuetuan', to: 1.2, durationMs: 800 }],
      },
    });
    expect(good.success).toBe(true);
    if (good.success) {
      expect(good.data.director?.camera?.[0]?.preset).toBe('wide');
    }
  });

  it('directorCues：按时间与 camera→scale→sound 顺序展开', () => {
    const cues = directorCues({
      camera: [{ at: 1000, preset: 'close', target: 'actor:xuetuan' }],
      scale: [{ at: 1000, actor: 'actor:xuetuan', to: 1.2 }],
      audio: [{ at: 0, sound: 'bgm:theme-calm', volume: 0.2 }],
    });
    expect(cues.map((item) => [item.at, item.cue.kind])).toEqual([
      [0, 'sound'],
      [1000, 'camera'],
      [1000, 'scale'],
    ]);
    expect(cues[0]?.cue).toMatchObject({ kind: 'sound', sound: 'bgm:theme-calm', volume: 0.2 });
    expect(cues[1]?.cue).toMatchObject({ kind: 'camera', preset: 'close', target: 'actor:xuetuan' });
  });
});
