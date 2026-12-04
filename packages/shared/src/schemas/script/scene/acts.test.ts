import { describe, expect, it } from 'vitest';
import { sceneSchema } from '../scene';
import {
  sceneActIssues,
  sceneActsSchema,
  SCENE_MAX_ACTS,
} from './acts';

const SCENE = {
  id: 'gen.acts',
  schemaVersion: 2,
  cast: ['actor:xuetuan', 'guest:neighbor'],
  guests: [{ id: 'neighbor', model: 'vrm:builtin:feibi', entranceAt: 0, exitAt: 50_000 }],
  beats: [
    { at: 0, cue: { kind: 'line', pool: 'ambient' } },
    { at: 60_000, cue: { kind: 'line', pool: 'ambient' } },
  ],
};

describe('v6.16 M1：多幕契约', () => {
  it('2–3 幕、首幕 at=0、按 at 升序、id 唯一', () => {
    expect(
      sceneActsSchema.safeParse([{ id: 'act.only', at: 0 }]).success,
    ).toBe(false);
    expect(
      sceneActsSchema.safeParse(
        Array.from({ length: SCENE_MAX_ACTS + 1 }, (_, index) => ({
          id: `act.${index}`,
          at: index * 1000,
        })),
      ).success,
    ).toBe(false);
    expect(
      sceneActsSchema.safeParse([
        { id: 'act.a', at: 1000 },
        { id: 'act.b', at: 2000 },
      ]).success,
    ).toBe(false);
    expect(
      sceneActsSchema.safeParse([
        { id: 'act.a', at: 0 },
        { id: 'act.b', at: 1000 },
        { id: 'act.b', at: 2000 },
      ]).success,
    ).toBe(false);
    expect(
      sceneActsSchema.safeParse([
        { id: 'act.a', at: 0 },
        { id: 'act.b', at: 5000 },
      ]).success,
    ).toBe(true);
  });

  it('sceneActIssues：幕不能晚于最后一条 beat，客串必须在 guests 中声明', () => {
    const issues = sceneActIssues(
      [
        { id: 'act.a', at: 0 },
        { id: 'act.b', at: 70_000, guests: ['ghost'] },
      ],
      { lastBeatAt: 60_000, guestIds: ['neighbor'] },
    );
    expect(issues).toEqual([
      { index: 1, field: 'at', message: '幕开始不能晚于最后一条 beat' },
      { index: 1, field: 'guests', message: '客串 ghost 未在 guests 中声明' },
    ]);
  });

  it('sceneSchema：合法多幕通过；越界幕与未声明客串被拒绝', () => {
    const good = sceneSchema.safeParse({
      ...SCENE,
      acts: [
        { id: 'act.opening', at: 0, scene: 'scene.desk-work' },
        { id: 'act.visit', at: 30_000, guests: ['neighbor'] },
      ],
    });
    expect(good.success).toBe(true);

    const lateAct = sceneSchema.safeParse({
      ...SCENE,
      acts: [
        { id: 'act.a', at: 0 },
        { id: 'act.b', at: 70_000 },
      ],
    });
    expect(lateAct.success).toBe(false);

    const undeclaredGuest = sceneSchema.safeParse({
      ...SCENE,
      acts: [
        { id: 'act.a', at: 0 },
        { id: 'act.b', at: 30_000, guests: ['ghost'] },
      ],
    });
    expect(undeclaredGuest.success).toBe(false);
  });
});
