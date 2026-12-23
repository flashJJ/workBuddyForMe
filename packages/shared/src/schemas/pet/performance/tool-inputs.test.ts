import { describe, expect, it } from 'vitest';
import { buildPetCapabilityManifest } from '../capabilities/build';
import {
  filterPetCapabilityManifest,
  petActInputSchema,
  petPerformInputSchema,
  petPerformItemsSchema,
  petPropInputSchema,
  petSayInputSchema,
  petStageInputSchema,
  toActDirective,
  toPerformDirective,
  toPropDirective,
  toSayDirective,
  toSceneDirective,
  toStageDirective,
} from './tool-inputs';
import { PET_PERFORM_TOOL_INPUT_SCHEMAS } from './tool-schemas';
import { petPublicPerformanceCommandSchema } from './directives';
import { petPerformanceRequestSchema } from './receipt';

const MANIFEST = buildPetCapabilityManifest({
  motions: [
    { id: 'motion.wave', durationMs: 2_000 },
    { id: 'motion.sit', durationMs: 3_000 },
  ],
  poses: ['pose.bow', 'pose.think'],
  props: [{ id: 'teacup', kind: 'hand' }],
  scenes: [{ id: 'scene.tea', durationMs: 5_000 }],
  stage: {
    camera: ['wide', 'close'],
    lighting: ['warm'],
    slots: ['left', 'center'],
    defaultMoveDurationMs: 1_200,
  },
});

describe('preview purpose 公共入口边界', () => {
  it('模型工具/MCP/HTTP public schema 拒绝 motion purpose=preview；主窗 IPC 请求可携带', () => {
    const step = { atMs: 0, directive: { kind: 'motion', id: 'vrma:x', purpose: 'preview' } };
    expect(petPerformItemsSchema.safeParse({ items: [step] }).success).toBe(false);
    expect(petPublicPerformanceCommandSchema.safeParse(step.directive).success).toBe(false);
    expect(petPublicPerformanceCommandSchema.safeParse({
      kind: 'sequence', items: [step],
    }).success).toBe(false);
    expect(petPerformanceRequestSchema.safeParse({
      requestId: 'r1', command: { kind: 'motion', id: 'vrma:x', purpose: 'preview', loop: false },
    }).success).toBe(true);
    expect(petPublicPerformanceCommandSchema.safeParse({
      kind: 'motion', id: 'vrma:x', loop: false,
    }).success).toBe(true);
  });
});

describe('v6.3 M3：工具入参 → 表演指令', () => {
  it('say / act 映射', () => {
    const say = petSayInputSchema.parse({ text: '你好', expression: 'joy' });
    expect(toSayDirective(say)).toEqual({ kind: 'say', text: '你好', expression: 'joy' });

    expect(
      toActDirective(petActInputSchema.parse({ kind: 'motion', id: 'motion.wave', loop: true })),
    ).toEqual({ kind: 'motion', id: 'motion.wave', loop: true });
    expect(
      toActDirective(petActInputSchema.parse({ kind: 'pose', id: 'pose.bow', holdMs: 1_200 })),
    ).toEqual({ kind: 'pose', id: 'pose.bow', holdMs: 1_200 });
    expect(
      toActDirective(petActInputSchema.parse({ kind: 'expression', tag: 'joy', intensity: 0.8 })),
    ).toEqual({ kind: 'expression', tag: 'joy', intensity: 0.8 });
  });

  it('act 缺少 id / tag 时拒绝；motion 127、pose 80 上限与指令 schema 一致', () => {
    expect(petActInputSchema.safeParse({ kind: 'motion' }).success).toBe(false);
    expect(petActInputSchema.safeParse({ kind: 'expression' }).success).toBe(false);
    expect(petActInputSchema.safeParse({
      kind: 'motion', id: `vrma:${'x'.repeat(122)}`,
    }).success).toBe(true);
    expect(petActInputSchema.safeParse({
      kind: 'motion', id: `vrma:${'x'.repeat(123)}`,
    }).success).toBe(false);
    expect(petActInputSchema.safeParse({
      kind: 'pose', id: 'p'.repeat(81),
    }).success).toBe(false);
  });

  it('prop / stage 映射', () => {
    expect(
      toPropDirective(petPropInputSchema.parse({ prop: 'teacup', action: 'place', slot: 'left' })),
    ).toEqual({ kind: 'prop', prop: 'teacup', action: 'place', slot: 'left' });

    expect(
      toStageDirective(
        petStageInputSchema.parse({
          action: 'move',
          to: { slot: 'right' },
          facing: 'camera',
        }),
      ),
    ).toEqual({ kind: 'move', to: { slot: 'right' }, facing: 'camera' });
    expect(
      toStageDirective(petStageInputSchema.parse({ action: 'camera', preset: 'close' })),
    ).toEqual({ kind: 'camera', preset: 'close' });
    expect(
      toStageDirective(petStageInputSchema.parse({ action: 'lighting', preset: 'warm' })),
    ).toEqual({ kind: 'lighting', preset: 'warm' });
  });

  it('stage 参数不完整时拒绝', () => {
    expect(petStageInputSchema.safeParse({ action: 'camera' }).success).toBe(false);
    expect(petStageInputSchema.safeParse({ action: 'move' }).success).toBe(false);
  });

  it('perform 映射为 sequence', () => {
    const input = petPerformItemsSchema.parse({
      items: [
        { atMs: 0, directive: { kind: 'move', to: { slot: 'right' } } },
        { atMs: 1_200, directive: { kind: 'say', text: '到了' } },
      ],
      totalMs: 3_000,
    });
    expect(toPerformDirective(input)).toMatchObject({ kind: 'sequence', totalMs: 3_000 });
    expect(toPerformDirective(input).items).toHaveLength(2);
  });

  it('perform 支持 programId，且与 items 互斥', () => {
    expect(petPerformInputSchema.parse({ programId: 'prog-1' })).toEqual({ programId: 'prog-1' });
    expect(
      petPerformInputSchema.safeParse({
        programId: 'prog-1',
        items: [{ atMs: 0, directive: { kind: 'say', text: 'hi' } }],
      }).success,
    ).toBe(false);
    expect(petPerformInputSchema.safeParse({}).success).toBe(false);
  });

  it('perform 支持 sceneId 播放场戏，且与 programId/items 互斥', () => {
    const input = petPerformInputSchema.parse({ sceneId: 'moment.bow' });
    expect(input).toEqual({ sceneId: 'moment.bow' });
    expect(toSceneDirective(input as { sceneId: string })).toEqual({
      kind: 'scene',
      sceneId: 'moment.bow',
    });
    expect(
      petPerformInputSchema.safeParse({
        sceneId: 'moment.bow',
        items: [{ atMs: 0, directive: { kind: 'say', text: 'hi' } }],
      }).success,
    ).toBe(false);
    expect(
      petPerformInputSchema.safeParse({ sceneId: 'moment.bow', programId: 'prog-1' }).success,
    ).toBe(false);
    const schema = PET_PERFORM_TOOL_INPUT_SCHEMAS.pet_perform as {
      properties: { sceneId?: { maxLength: number } };
    };
    expect(schema.properties.sceneId?.maxLength).toBe(80);
  });
});

describe('U3-3：pet_act 工具声明与运行时长度一致', () => {
  it('基础 id 允许 127，pose 经 if/then 收紧到 80', () => {
    const schema = PET_PERFORM_TOOL_INPUT_SCHEMAS.pet_act as {
      properties: { id: { maxLength: number } };
      anyOf: Array<{ then: { properties: { id: { maxLength: number } } } }>;
    };
    expect(schema.properties.id.maxLength).toBe(127);
    expect(schema.anyOf[0]?.then.properties.id.maxLength).toBe(80);
  });
});

describe('v6.3 M3：能力清单过滤', () => {
  it('kind 分组 + query 子串 + 分页', () => {
    expect(filterPetCapabilityManifest(MANIFEST, { kind: 'motions' })).toMatchObject({
      digest: MANIFEST.digest,
      kind: 'motions',
    });
    const filtered = filterPetCapabilityManifest(MANIFEST, {
      kind: 'motions',
      query: 'wav',
    }) as { items: Array<{ id: string }> };
    expect(filtered.items.map((item) => item.id)).toEqual(['motion.wave']);

    const paged = filterPetCapabilityManifest(MANIFEST, {
      kind: 'poses',
      limit: 1,
      offset: 1,
    }) as { items: string[] };
    expect(paged.items).toEqual(['pose.think']);
  });

  it('不传 kind 时返回完整分组与 limits', () => {
    const full = filterPetCapabilityManifest(MANIFEST) as {
      motions: unknown[];
      props: unknown[];
      limits: unknown;
      programs: unknown[];
    };
    expect(full.motions).toHaveLength(2);
    expect(full.props).toHaveLength(1);
    expect(full.limits).toBeTruthy();
    expect(full.programs).toEqual([]);
  });

  it('节目按 id/name 过滤并给最小枚举面', () => {
    const program = {
      id: 'prog-tea',
      name: '端茶',
      items: [
        { atMs: 0, directive: { kind: 'say' as const, text: '来了' } },
        { atMs: 1_500, directive: { kind: 'prop' as const, prop: 'teacup', action: 'place' as const } },
      ],
      totalMs: 4_000,
      createdAt: 1,
      updatedAt: 2,
    };
    const filtered = filterPetCapabilityManifest(MANIFEST, { kind: 'programs' }, [program]) as {
      items: Array<{ id: string; name: string; durationMs: number; steps: number }>;
    };
    expect(filtered.items).toEqual([
      { id: 'prog-tea', name: '端茶', durationMs: 4_000, steps: 2 },
    ]);
    expect(
      (
        filterPetCapabilityManifest(MANIFEST, { kind: 'programs', query: '端' }, [program]) as {
          items: unknown[];
        }
      ).items,
    ).toHaveLength(1);
  });
});
