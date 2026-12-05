import { describe, expect, it } from 'vitest';
import type { Scene } from '../../scene';
import { validatePerformanceRefs } from './validate';

const catalog = {
  props: { teacup: { kind: 'hand' as const }, desk: { kind: 'stage' as const } },
  sceneSets: ['scene.desk-work'],
  guests: [],
  models: ['vrm:builtin:xuetuan', 'vrm:builtin:feibi'],
};

describe('v6.13 M1：演出引用统一校验器', () => {
  it('场景组：未登记/非 stage 道具、实例键重复、id 冲突都被拒绝', () => {
    const problems = validatePerformanceRefs(
      {
        sceneSets: [
          {
            id: 'scene.desk-work',
            presets: { stage: [{ id: 'desk', x: 0, y: 0, z: 0, rotationY: 0 }] },
          },
          {
            id: 'scene.bad',
            presets: {
              pet: [
                { id: 'missing', x: 0, y: 0, z: 0, rotationY: 0 },
                { id: 'teacup', key: 'dup', x: 0, y: 0, z: 0, rotationY: 0 },
                { id: 'desk', key: 'dup', x: 0, y: 0, z: 0, rotationY: 0 },
              ],
            },
          },
        ],
      },
      catalog,
    );
    const reasons = problems.map((problem) => problem.reason);
    expect(reasons).toContain('id-conflict');
    expect(reasons).toContain('prop:unknown:missing');
    expect(reasons).toContain('prop:not-stage:teacup');
    expect(reasons).toContain('key:duplicate:dup');
  });

  it('客串角色卡：模型未登记拒绝', () => {
    const problems = validatePerformanceRefs(
      {
        guests: [
          { id: 'neighbor', model: 'vrm:builtin:feibi' },
          { id: 'courier', model: 'vrm:builtin:ghost' },
        ],
      },
      catalog,
    );
    expect(problems).toEqual([{ scope: 'guest', id: 'courier', reason: 'model:unknown:vrm:builtin:ghost' }]);
  });

  it('剧本：guest 未声明/模型未登记、prop/scene cue 引用未知 id 都进问题清单', () => {
    const scene = {
      id: 'show.test',
      cast: ['actor:xuetuan', 'guest:neighbor', 'guest:courier'],
      guests: [{ id: 'neighbor', model: 'vrm:builtin:feibi' }, { id: 'courier' }],
      beats: [
        { at: 0, cue: { kind: 'prop', prop: 'missing-prop', action: 'hold' } },
        { at: 100, cue: { kind: 'scene', scene: 'scene.unknown', action: 'show' } },
      ],
    } as unknown as Scene;
    const problems = validatePerformanceRefs({ scenes: [scene] }, catalog);
    const reasons = problems.map((problem) => problem.reason);
    expect(reasons).toContain('guest:card:missing:courier');
    expect(reasons).toContain('prop:unknown:missing-prop');
    expect(reasons).toContain('scene:unknown:scene.unknown');
  });

  it('v6.17：镜头道具目标必须在注册表内（beat 与导演轨道）', () => {
    const scene = {
      id: 'show.camera-prop',
      cast: ['actor:xuetuan'],
      beats: [
        { at: 0, cue: { kind: 'camera', preset: 'close', target: 'prop:teacup' } },
        { at: 100, cue: { kind: 'camera', preset: 'close', target: 'prop:ghost' } },
      ],
      director: { camera: [{ at: 200, preset: 'close', target: 'prop:ghost' }] },
    } as unknown as Scene;
    const reasons = validatePerformanceRefs({ scenes: [scene] }, catalog).map(
      (problem) => problem.reason,
    );
    expect(reasons).not.toContain('prop:unknown:teacup');
    expect(reasons.filter((reason) => reason === 'prop:unknown:ghost')).toHaveLength(2);
  });

  it('常驻 cast 仅在提供 actors 目录时校验', () => {
    const scene = { id: 'show.cast', cast: ['actor:ghost'], beats: [] } as unknown as Scene;
    expect(validatePerformanceRefs({ scenes: [scene] }, catalog)).toEqual([]);
    expect(
      validatePerformanceRefs({ scenes: [scene] }, { ...catalog, actors: ['actor:xuetuan'] }),
    ).toEqual([{ scope: 'scene', id: 'show.cast', reason: 'actor:unknown:actor:ghost' }]);
  });
});
