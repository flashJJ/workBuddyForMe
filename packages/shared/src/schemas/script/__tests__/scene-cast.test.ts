import { describe, expect, it } from 'vitest';
import { presetSchema, resolvePreset } from '../presets';
import { SCRIPT_SCHEMA_VERSION, sceneSchema } from '../scene';

describe('sceneSchema（cast / 客串 / 兼容）', () => {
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
