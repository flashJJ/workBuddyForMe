import { describe, expect, it } from 'vitest';
import { presetSchema, resolvePreset } from './presets';
import {
  BEAT_MAX_MS,
  LEGACY_SCRIPT_SCHEMA_VERSION,
  SCRIPT_SCHEMA_VERSION,
  sceneSchema,
  sceneSchemaVersion,
} from './scene';

const minimalScene = {
  id: 'ambient.whisper',
  beats: [{ at: 0, cue: { kind: 'line', pool: 'ambient' } }],
} as const;

describe('sceneSchema（Scene / Beat 契约）', () => {
  it('最小场景应用缺省值', () => {
    const scene = sceneSchema.parse(minimalScene);
    expect(scene.priority).toBe(2);
    expect(scene.cooldownMs).toBe(0);
    expect(scene.interrupt).toBe('all');
    expect(scene.triggers).toEqual([]);
    expect(scene.gating).toBeUndefined();
    // 旧剧本零回归：缺省不带 schemaVersion / showType 等 v2 字段
    expect(scene.schemaVersion).toBeUndefined();
    expect(scene.showType).toBeUndefined();
    expect(scene.cast).toBeUndefined();
    expect(scene.stage).toBeUndefined();
  });

  it('完整场景解析：触发键 / 门控 / 抢占 / 多 beat', () => {
    const scene = sceneSchema.parse({
      id: 'touch.head-tap',
      triggers: ['touch::head::tap'],
      priority: 1,
      cooldownMs: 500,
      interrupt: 'never',
      gating: { all: [{ level: { min: 'acquaintance' } }, { not: { flag: 'sleeping' } }] },
      beats: [
        { at: 0, cue: { kind: 'motion', motion: 'motion:wave.vrma' } },
        { at: 120, cue: { kind: 'expression', tag: 'joy', holdMs: 1200 } },
        { at: 300, cue: { kind: 'branch', if: { flag: 'busy' }, then: [] } },
      ],
    });
    expect(scene.triggers).toEqual(['touch::head::tap']);
    expect(scene.priority).toBe(1);
    expect(scene.interrupt).toBe('never');
    expect(scene.beats).toHaveLength(3);
  });

  it('拒绝非法字段与空时间轴', () => {
    expect(sceneSchema.safeParse({ ...minimalScene, priority: 4 }).success).toBe(false);
    expect(sceneSchema.safeParse({ ...minimalScene, priority: -1 }).success).toBe(false);
    expect(sceneSchema.safeParse({ ...minimalScene, interrupt: 'ambient' }).success).toBe(false);
    expect(sceneSchema.safeParse({ ...minimalScene, cooldownMs: -1 }).success).toBe(false);
    expect(sceneSchema.safeParse({ id: '', beats: minimalScene.beats }).success).toBe(false);
    expect(sceneSchema.safeParse({ id: 'x', beats: [] }).success).toBe(false);
    expect(
      sceneSchema.safeParse({ id: 'x', beats: [{ at: -1, cue: { kind: 'wait', ms: 0 } }] }).success,
    ).toBe(false);
    expect(
      sceneSchema.safeParse({
        id: 'x',
        beats: [{ at: BEAT_MAX_MS + 1, cue: { kind: 'wait', ms: 0 } }],
      }).success,
    ).toBe(false);
  });

  it('beats 必须按 at 升序（错误路径指向 beats.<i>.at）', () => {
    const result = sceneSchema.safeParse({
      id: 'x',
      beats: [
        { at: 200, cue: { kind: 'wait', ms: 0 } },
        { at: 100, cue: { kind: 'wait', ms: 0 } },
      ],
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.path).toEqual(['beats', 1, 'at']);
  });

  it('版本辅助函数：缺失按 v1，显式声明按声明值', () => {
    expect(sceneSchemaVersion({})).toBe(LEGACY_SCRIPT_SCHEMA_VERSION);
    expect(sceneSchemaVersion({ schemaVersion: 2 })).toBe(2);
  });

  it('v2 场景可声明演出类型 / 角色 / 舞台与新 cue', () => {
    const scene = sceneSchema.parse({
      id: 'show.tea',
      schemaVersion: SCRIPT_SCHEMA_VERSION,
      showType: 'dialogue',
      cast: ['actor:ranka', 'actor:feibi'],
      stage: {
        lighting: 'warm',
        positions: { 'actor:ranka': { x: 0, z: 1 } },
      },
      beats: [
        { at: 0, cue: { kind: 'camera', preset: 'wide' } },
        {
          at: 500,
          cue: { kind: 'sequence', steps: [{ at: 0, gesture: 'nod' }], totalMs: 1200 },
        },
      ],
    });
    expect(scene.schemaVersion).toBe(2);
    expect(scene.showType).toBe('dialogue');
    expect(scene.cast).toEqual(['actor:ranka', 'actor:feibi']);
    expect(scene.stage?.lighting).toBe('warm');
  });

  it('版本缺失按 v1：v2 能力被拒绝并指向 schemaVersion', () => {
    const result = sceneSchema.safeParse({
      id: 'show.legacy',
      showType: 'dance',
      beats: [{ at: 0, cue: { kind: 'line', pool: 'ambient' } }],
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.path).toEqual(['schemaVersion']);

    const nested = sceneSchema.safeParse({
      id: 'show.nested',
      beats: [
        {
          at: 0,
          cue: {
            kind: 'branch',
            if: { flag: 'busy' },
            then: [{ kind: 'prop', prop: 'teacup', action: 'use' }],
          },
        },
      ],
    });
    expect(nested.success).toBe(false);

    // v6.0 M1：方向变体也是 v2 能力
    expect(
      sceneSchema.safeParse({
        id: 'show.direction',
        beats: [{ at: 0, cue: { kind: 'motion', motion: 'motion.point', direction: 'left' } }],
      }).success,
    ).toBe(false);
  });

  it('v6.0 M5：actor 必须属于 cast；未声明 cast 时拒绝 actor', () => {
    const ok = sceneSchema.parse({
      id: 'show.actor',
      schemaVersion: SCRIPT_SCHEMA_VERSION,
      showType: 'dialogue',
      cast: ['actor:ranka', 'actor:feibi'],
      beats: [
        { at: 0, cue: { kind: 'line', pool: 'ambient', actor: 'actor:ranka' } },
        {
          at: 100,
          cue: {
            kind: 'sequence',
            actor: 'actor:feibi',
            steps: [{ at: 0, gesture: 'nod' }],
            totalMs: 800,
          },
        },
      ],
    });
    expect(ok.beats[0]?.cue).toMatchObject({ actor: 'actor:ranka' });

    const missing = sceneSchema.safeParse({
      id: 'show.actor-missing',
      schemaVersion: SCRIPT_SCHEMA_VERSION,
      showType: 'dialogue',
      cast: ['actor:ranka'],
      beats: [{ at: 0, cue: { kind: 'line', pool: 'ambient', actor: 'actor:feibi' } }],
    });
    expect(missing.success).toBe(false);

    const noCast = sceneSchema.safeParse({
      id: 'show.actor-no-cast',
      schemaVersion: SCRIPT_SCHEMA_VERSION,
      showType: 'dialogue',
      beats: [{ at: 0, cue: { kind: 'line', pool: 'ambient', actor: 'actor:ranka' } }],
    });
    expect(noCast.success).toBe(false);
  });

  it('v6.12：客串声明与 cast 引用一一对应，最多 2 人', () => {
    const guest = { id: 'neighbor', model: 'vrm:builtin:feibi', name: '邻居' };
    const ok = sceneSchema.parse({
      id: 'show.guest',
      schemaVersion: SCRIPT_SCHEMA_VERSION,
      cast: ['actor:ranka', 'guest:neighbor'],
      guests: [guest],
      beats: [
        { at: 0, cue: { kind: 'line', pool: 'ambient', actor: 'actor:ranka' } },
        { at: 1000, cue: { kind: 'line', pool: 'ambient', actor: 'guest:neighbor' } },
      ],
    });
    expect(ok.guests?.[0]?.id).toBe('neighbor');

    // 客串未在 cast 中引用
    expect(
      sceneSchema.safeParse({
        id: 'show.guest-unreferenced',
        schemaVersion: SCRIPT_SCHEMA_VERSION,
        cast: ['actor:ranka'],
        guests: [guest],
        beats: [{ at: 0, cue: { kind: 'line', pool: 'ambient' } }],
      }).success,
    ).toBe(false);

    // cast 引用了未声明的客串
    expect(
      sceneSchema.safeParse({
        id: 'show.guest-undeclared',
        schemaVersion: SCRIPT_SCHEMA_VERSION,
        cast: ['actor:ranka', 'guest:missing'],
        beats: [{ at: 0, cue: { kind: 'line', pool: 'ambient' } }],
      }).success,
    ).toBe(false);

    // exitAt 必须晚于 entranceAt
    expect(
      sceneSchema.safeParse({
        id: 'show.guest-window',
        schemaVersion: SCRIPT_SCHEMA_VERSION,
        cast: ['guest:neighbor'],
        guests: [{ ...guest, entranceAt: 5000, exitAt: 3000 }],
        beats: [{ at: 0, cue: { kind: 'line', pool: 'ambient' } }],
      }).success,
    ).toBe(false);

    // 超过 2 个客串
    expect(
      sceneSchema.safeParse({
        id: 'show.guest-budget',
        schemaVersion: SCRIPT_SCHEMA_VERSION,
        cast: ['guest:a', 'guest:b', 'guest:c'],
        guests: ['a', 'b', 'c'].map((id) => ({ id, model: 'vrm:builtin:feibi' })),
        beats: [{ at: 0, cue: { kind: 'line', pool: 'ambient' } }],
      }).success,
    ).toBe(false);

    // guests 是 v2 能力
    expect(
      sceneSchema.safeParse({
        id: 'show.guest-legacy',
        cast: ['guest:neighbor'],
        guests: [guest],
        beats: [{ at: 0, cue: { kind: 'line', pool: 'ambient' } }],
      }).success,
    ).toBe(false);
  });

  it('schemaVersion 不能超过当前版本', () => {
    expect(
      sceneSchema.safeParse({
        id: 'show.future',
        schemaVersion: SCRIPT_SCHEMA_VERSION + 1,
        beats: [{ at: 0, cue: { kind: 'wait', ms: 0 } }],
      }).success,
    ).toBe(false);
  });

  it('v1 兼容：旧 move / 旧道具动作不要求版本升级', () => {
    const scene = sceneSchema.parse({
      id: 'legacy.compat',
      beats: [
        { at: 0, cue: { kind: 'move', target: 'center', durationMs: 800 } },
        { at: 100, cue: { kind: 'prop', prop: 'teacup', action: 'attach' } },
        { at: 200, cue: { kind: 'prop', prop: 'table', action: 'show' } },
      ],
    });
    expect(scene.beats).toHaveLength(3);
  });
});

describe('presetSchema / resolvePreset（Preset 契约）', () => {
  const preset = presetSchema.parse({
    id: 'pose.wave',
    beats: [{ at: 0, cue: { kind: 'gesture', gesture: 'tilt' } }],
  });

  it('按 id 解析，未命中返回 null', () => {
    expect(resolvePreset([preset], 'pose.wave')).toBe(preset);
    expect(resolvePreset([preset], 'pose.none')).toBeNull();
  });

  it('preset 的 beat 同样要求非空与升序', () => {
    expect(presetSchema.safeParse({ id: 'p', beats: [] }).success).toBe(false);
    expect(
      presetSchema.safeParse({
        id: 'p',
        beats: [
          { at: 5, cue: { kind: 'wait', ms: 0 } },
          { at: 1, cue: { kind: 'wait', ms: 0 } },
        ],
      }).success,
    ).toBe(false);
  });
});
