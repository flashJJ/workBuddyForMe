import { afterEach, describe, expect, it } from 'vitest';
import { registerGuestCards, resetGuestCards } from '../../vrm/props/scene/guest-cards';
import { registerSceneSets, resetPackSceneSets } from '../../vrm/props/scene/scene-sets';
import { SCRIPT_PRIMITIVES, createScriptPrimitives, createScriptPrimitiveSets } from './registry';

describe('剧本原语注册表（P8.1）', () => {
  afterEach(() => {
    resetGuestCards();
    resetPackSceneSets();
  });

  it('覆盖生成器需要的全部原语类别', () => {
    expect(SCRIPT_PRIMITIVES.poses).toContain('pose.idle-body');
    expect(SCRIPT_PRIMITIVES.posePresets).toContain('squash');
    expect(SCRIPT_PRIMITIVES.motions).toContain('motion.wave');
    expect(SCRIPT_PRIMITIVES.behaviors).toContain('behavior.bow');
    expect(SCRIPT_PRIMITIVES.expressions).toContain('joy');
    expect(SCRIPT_PRIMITIVES.gestures).toContain('nod');
    expect(SCRIPT_PRIMITIVES.lookTargets).toContain('camera');
    expect(SCRIPT_PRIMITIVES.linePools).toContain('head-tap');
    expect(SCRIPT_PRIMITIVES.props).toContainEqual({ id: 'teacup', kind: 'hand' });
    expect(SCRIPT_PRIMITIVES.props).toContainEqual({ id: 'table', kind: 'stage' });
  });

  it('集合视图可追加自定义 pose 预设，并保留道具类型', () => {
    const sets = createScriptPrimitiveSets(['custom-preset']);
    expect(sets.presets.has('custom-preset')).toBe(true);
    expect(sets.presets.has('squash')).toBe(true);
    expect(sets.poses.has('pose.idle-body')).toBe(true);
    expect(sets.props.get('teacup')).toBe('hand');
    expect(sets.props.get('table')).toBe('stage');
  });

  it('v3.1：白名单可由注入的内容快照派生', () => {
    const catalog = createScriptPrimitives({
      version: 'test-1',
      poses: [{ id: 'pose.only', mask: { include: ['head'] }, bones: {} }],
      motions: [],
      behaviors: [],
    });
    expect(catalog.poses).toEqual(['pose.only']);
    expect(catalog.motions).toEqual([]);
    expect(catalog.behaviors).toEqual([]);
    expect(catalog.posePresets).toContain('squash');
    expect(catalog.props).toContainEqual({ id: 'teacup', kind: 'hand' });
  });

  it('v4.0：集合视图跟随注入的内容快照，不再保留内置 id', () => {
    const sets = createScriptPrimitiveSets([], {
      version: 'packs:test',
      poses: [{ id: 'pack.pose.wave', mask: { include: ['head'] }, bones: {} }],
      motions: [],
      behaviors: [],
    });
    expect(sets.poses.has('pack.pose.wave')).toBe(true);
    expect(sets.poses.has('pose.idle-body')).toBe(false);
  });

  it('v6.13 M3：场景组与客串角色卡由运行时注册表派生', () => {
    expect(SCRIPT_PRIMITIVES.scenes).toContain('scene.desk-work');
    expect(SCRIPT_PRIMITIVES.guests).toEqual([]);

    registerGuestCards([{ id: 'neighbor', model: 'vrm:builtin:feibi', name: '邻居' }]);
    registerSceneSets([
      {
        id: 'scene.picnic',
        presets: { stage: [{ id: 'rug', x: 0, y: 0, z: 0, rotationY: 0 }] },
      },
    ]);

    const catalog = createScriptPrimitives();
    expect(catalog.guests).toEqual([
      { id: 'neighbor', model: 'vrm:builtin:feibi', name: '邻居' },
    ]);
    expect(catalog.guestModels).toContain('vrm:builtin:xuetuan');
    expect(catalog.scenes).toContain('scene.picnic');

    // 校验集合每次按当前注册表派生，内容包新增场景组立即可用
    expect(createScriptPrimitiveSets().scenes.has('scene.picnic')).toBe(true);
  });
});
