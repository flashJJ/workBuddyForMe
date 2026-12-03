import { describe, expect, it } from 'vitest';
import { PROPS } from '../prop-manifest';
import { BEHAVIOR_SCENES, SCENE_SETS, sceneSetFor, validateSceneSet } from './scene-sets';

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
    expect(sceneSetFor('scene.unknown', 'pet')).toBeNull();
  });
});
