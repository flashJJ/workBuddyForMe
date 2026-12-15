import { describe, expect, it } from 'vitest';
import {
  PET_CAPABILITY_MANIFEST_VERSION,
  buildPetCapabilityManifest,
  findMissingCapabilities,
  petCapabilityManifestSchema,
  type PetCapabilitySources,
} from './capabilities';
import {
  PET_PERFORMANCE_MAX_CALLS_PER_TURN,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_PERFORMANCE_SAY_MAX_CHARS,
  petPerformanceCommandSchema,
} from './performance';

function sources(): PetCapabilitySources {
  return {
    motions: [
      { id: 'motion.wave', durationMs: 1_900, loop: false },
      { id: 'motion.sway', durationMs: 2_400, loop: true, source: 'pack' },
    ],
    poses: ['pose.idle-body', 'pose.wave-raised'],
    props: [
      { id: 'teacup', kind: 'hand', license: 'CC0-1.0', use: 'pose.prop-hold' },
      { id: 'table', kind: 'stage', license: 'CC0-1.0', topY: 0.26 },
      { id: 'chair', kind: 'stage', license: 'CC0-1.0', seat: true },
    ],
    scenes: [{ id: 'pool.morning-tea', durationMs: 5_200, props: ['teacup', 'table'] }],
    stage: {
      camera: ['wide', 'close'],
      lighting: ['warm', 'none'],
      slots: ['left', 'center', 'right'],
      defaultMoveDurationMs: 1_200,
    },
  };
}

describe('v6.3 M0：能力清单', () => {
  it('由注册表数据构建，默认值与预算口径齐全', () => {
    const manifest = buildPetCapabilityManifest(sources());
    expect(petCapabilityManifestSchema.safeParse(manifest).success).toBe(true);
    expect(manifest.version).toBe(PET_CAPABILITY_MANIFEST_VERSION);
    expect(manifest.digest).toMatch(/^[0-9a-f]{8}$/);
    expect(manifest.say.maxChars).toBe(PET_PERFORMANCE_SAY_MAX_CHARS);
    expect(manifest.say.expressions).toContain('joy');
    expect(manifest.limits.maxSequenceMs).toBe(PET_PERFORMANCE_MAX_SEQUENCE_MS);
    expect(manifest.limits.maxCallsPerTurn).toBe(PET_PERFORMANCE_MAX_CALLS_PER_TURN);
    expect(manifest.motions[1]).toMatchObject({ id: 'motion.sway', loop: true, source: 'pack' });
    expect(manifest.scenes[0]?.props).toEqual(['teacup', 'table']);
  });

  it('digest 只随内容变化，重复构建稳定', () => {
    const first = buildPetCapabilityManifest(sources());
    const second = buildPetCapabilityManifest(sources());
    expect(second.digest).toBe(first.digest);

    const changed = sources();
    changed.motions = [...changed.motions, { id: 'motion.bow', durationMs: 2_100 }];
    expect(buildPetCapabilityManifest(changed).digest).not.toBe(first.digest);
  });

  it('重复 id 或场戏引用未登记道具直接抛错', () => {
    const duplicated = sources();
    duplicated.motions = [...duplicated.motions, { id: 'motion.wave', durationMs: 1 }];
    expect(() => buildPetCapabilityManifest(duplicated)).toThrow(/重复 id/);

    const unknownProp = sources();
    unknownProp.scenes = [{ id: 'pool.bad', durationMs: 1_000, props: ['moon'] }];
    expect(() => buildPetCapabilityManifest(unknownProp)).toThrow(/未登记道具/);
  });
});

describe('v6.3 M0：未知能力判定', () => {
  const manifest = buildPetCapabilityManifest(sources());

  it('走位 + 已知道具 + 台词不报缺失', () => {
    const command = petPerformanceCommandSchema.parse({
      kind: 'sequence',
      items: [
        { atMs: 0, directive: { kind: 'motion', id: 'motion.wave' } },
        { atMs: 900, directive: { kind: 'prop', prop: 'teacup', action: 'attach' } },
        { atMs: 1_500, directive: { kind: 'say', text: '给你倒杯茶', expression: 'joy' } },
        { atMs: 2_000, directive: { kind: 'camera', preset: 'close' } },
        { atMs: 2_100, directive: { kind: 'lighting', preset: 'warm' } },
      ],
    });
    expect(findMissingCapabilities(command, manifest)).toEqual([]);
  });

  it('vrma: 动态引用不被静态内置清单误判；127 字符引用可通过指令 schema', () => {
    const dynamic = petPerformanceCommandSchema.parse({
      kind: 'motion', id: 'vrma:wave',
    });
    expect(findMissingCapabilities(dynamic, manifest)).toEqual([]);
    const longId = `vrma:${'x'.repeat(122)}`;
    expect(longId).toHaveLength(127);
    expect(petPerformanceCommandSchema.safeParse({ kind: 'motion', id: longId }).success).toBe(true);
    expect(petPerformanceCommandSchema.safeParse({
      kind: 'motion', id: `vrma:${'x'.repeat(123)}`,
    }).success).toBe(false);
    const legacyLong = `motion:${'x'.repeat(120)}`;
    expect(petPerformanceCommandSchema.safeParse({ kind: 'motion', id: legacyLong }).success).toBe(true);
  });

  it('逐类报出未知 id，并去重保序', () => {
    const command = petPerformanceCommandSchema.parse({
      kind: 'sequence',
      items: [
        { atMs: 0, directive: { kind: 'motion', id: 'motion.unknown' } },
        { atMs: 100, directive: { kind: 'pose', id: 'pose.unknown' } },
        { atMs: 200, directive: { kind: 'prop', prop: 'moon', action: 'attach' } },
        { atMs: 300, directive: { kind: 'expression', tag: 'joy' } },
        { atMs: 400, directive: { kind: 'motion', id: 'motion.unknown' } },
        { atMs: 500, directive: { kind: 'say', text: '嗨' } },
        { atMs: 600, directive: { kind: 'camera', preset: 'wide' } },
      ],
    });
    expect(findMissingCapabilities(command, manifest)).toEqual([
      { kind: 'motion', id: 'motion.unknown' },
      { kind: 'pose', id: 'pose.unknown' },
      { kind: 'prop', id: 'moon' },
    ]);
  });

  it('sit 只接受带 seat 锚点的道具，stand 不要求锚点', () => {
    const manifest = buildPetCapabilityManifest(sources());
    const sitChair = petPerformanceCommandSchema.parse({
      kind: 'prop', prop: 'chair', action: 'sit',
    });
    const sitTable = petPerformanceCommandSchema.parse({
      kind: 'prop', prop: 'table', action: 'sit',
    });
    const stand = petPerformanceCommandSchema.parse({
      kind: 'prop', prop: 'chair', action: 'stand',
    });
    expect(findMissingCapabilities(sitChair, manifest)).toEqual([]);
    expect(findMissingCapabilities(sitTable, manifest)).toEqual([{ kind: 'seat', id: 'table' }]);
    expect(findMissingCapabilities(stand, manifest)).toEqual([]);
    expect(manifest.props.find((item) => item.id === 'chair')?.seat).toBe(true);
  });

  it('场戏：未知 sceneId 与内联 beats 里的未知道具都会报出', () => {
    const unknownScene = petPerformanceCommandSchema.parse({ kind: 'scene', sceneId: 'pool.none' });
    expect(findMissingCapabilities(unknownScene, manifest)).toEqual([
      { kind: 'scene', id: 'pool.none' },
    ]);

    const inline = petPerformanceCommandSchema.parse({
      kind: 'scene',
      beats: [{ at: 0, cue: { kind: 'prop', prop: 'moon', action: 'show' } }],
    });
    expect(findMissingCapabilities(inline, manifest)).toEqual([{ kind: 'prop', id: 'moon' }]);
  });
});
