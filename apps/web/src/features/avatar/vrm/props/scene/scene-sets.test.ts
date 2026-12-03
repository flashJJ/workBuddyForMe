import { describe, expect, it } from 'vitest';
import { PROPS } from '../prop-manifest';
import {
  BEHAVIOR_SCENES,
  SCENE_SETS,
  registerSceneSets,
  resetPackSceneSets,
  scenePlacements,
  sceneSetFor,
  validateSceneSet,
} from './scene-sets';

describe('场景组（v6.8）', () => {
  it('所有场景组只引用已登记的 stage 道具', () => {
    for (const spec of Object.values(SCENE_SETS)) {
      expect(validateSceneSet(spec), spec.id).toEqual([]);
    }
  });

  it('work-focus 映射到桌边场景组', () => {
    expect(BEHAVIOR_SCENES['behavior.work-focus']).toBe('scene.desk-work');
    for (const sceneId of Object.values(BEHAVIOR_SCENES)) {
      expect(SCENE_SETS[sceneId], sceneId).toBeDefined();
    }
  });

  it('桌面小物落在桌面上，桌子在角色前方', () => {
    const items = sceneSetFor('scene.desk-work', 'pet');
    expect(items).not.toBeNull();
    const topY = PROPS.desk?.topY ?? 0;
    expect(topY).toBeGreaterThan(0.9);
    const desk = items?.find((item) => item.id === 'desk');
    expect(desk?.z).toBeGreaterThan(0);
    for (const id of ['laptop', 'papers']) {
      const item = items?.find((entry) => entry.id === id);
      expect(item?.y, id).toBeCloseTo(topY, 3);
    }
  });

  it('未登记道具或非 stage 道具会被校验拦下', () => {
    const problems = validateSceneSet({
      id: 'scene.bad',
      presets: {
        pet: [
          { id: 'missing', x: 0, y: 0, z: 0, rotationY: 0 },
          { id: 'teacup', x: 0, y: 0, z: 0, rotationY: 0 },
        ],
      },
    });
    expect(problems.length).toBe(2);
    expect(problems.some((item) => item.includes('prop:unknown:missing'))).toBe(true);
    expect(problems.some((item) => item.includes('prop:not-stage:teacup'))).toBe(true);
    expect(sceneSetFor('scene.unknown', 'pet')).toBeNull();
  });

  it('v6.10：四套场景组、同 id 多实例与实例键校验', () => {
    expect(Object.keys(SCENE_SETS)).toEqual([
      'scene.desk-work',
      'scene.study-room',
      'scene.living-room',
      'scene.meeting-room',
    ]);
    const chairs = scenePlacements('scene.meeting-room', 'stage')?.filter((item) => item.prop === 'chair') ?? [];
    expect(chairs.map((item) => item.id)).toEqual(['chair-left', 'chair-right']);
    // 旧场景组缺省 prop=id，调用方不需要改
    const desk = scenePlacements('scene.desk-work', 'pet')?.find((item) => item.id === 'desk');
    expect(desk?.prop).toBe('desk');

    const duplicated = validateSceneSet({
      id: 'scene.dup',
      presets: {
        pet: [
          { id: 'chair', key: 'a', x: 0, y: 0, z: 0, rotationY: 0 },
          { id: 'chair', key: 'a', x: 0.3, y: 0, z: 0, rotationY: 0 },
        ],
      },
    });
    expect(duplicated.some((item) => item.includes('key:duplicate:a'))).toBe(true);
  });

  it('v6.13：内容包场景组叠加生效，内置 id 冲突拒绝；可复位', () => {
    const rejected = registerSceneSets([
      {
        id: 'scene.picnic',
        presets: { stage: [{ id: 'desk', x: 0, y: 0, z: 0.3, rotationY: 0, seat: 'center' }] },
      },
      {
        id: 'scene.desk-work',
        presets: { pet: [{ id: 'desk', x: 0, y: 0, z: 0, rotationY: 0 }] },
      },
    ]);
    expect(rejected).toEqual(['scene.desk-work']);
    expect(scenePlacements('scene.picnic', 'stage')?.[0]).toMatchObject({ prop: 'desk', seat: 'center' });
    expect(sceneSetFor('scene.desk-work', 'pet')?.length).toBeGreaterThan(0);

    resetPackSceneSets();
    expect(sceneSetFor('scene.picnic', 'stage')).toBeNull();
  });
});
