import { describe, expect, it } from 'vitest';
import {
  contentPackPayloadSchema,
  parseContentPackActionRef,
  type ContentPackPayload,
} from './content-pack';
import {
  assessContentPackAvailability,
  compileContentPackInteractions,
  validateContentPackDeclaration,
} from './content-pack-report';
import { chainOf } from '../interaction/interaction-chains';
import { buildInteractionGraph } from '../interaction/interaction-graph';
import { resolveInteraction } from '../interaction/interaction-resolvers';

function payload(over: Record<string, unknown> = {}): ContentPackPayload {
  return contentPackPayloadSchema.parse({
    name: '统一内容包',
    actions: ['procedural:motion.wave', 'pose:pose.bow'],
    requires: ['body', 'face'],
    interactions: [
      {
        id: 'pack.sample-hello',
        triggerKey: 'touch::head::tap',
        priority: 'normal',
        cooldownMs: 800,
        actions: [
          { type: 'controller.flashExpression', tag: 'joy', durationMs: 1600 },
          { type: 'controller.playSquash', scaleX: 1.04, scaleY: 0.96, durationMs: 320 },
        ],
      },
    ],
    scenes: [
      {
        id: 'pack.sample-nod',
        triggers: ['touch::head::tap'],
        beats: [
          { at: 0, cue: { kind: 'gesture', gesture: 'nod' } },
          { at: 100, cue: { kind: 'motion', motion: 'procedural:motion.wave' } },
        ],
      },
    ],
    ...over,
  });
}

describe('v7.71 U6-2：统一内容包契约', () => {
  it('解析统一动作 ID：procedural/vrma/behavior/pose 与旧 motion 别名，拒绝越权或畸形前缀', () => {
    expect(parseContentPackActionRef('procedural:motion.wave')).toMatchObject({
      kind: 'procedural', id: 'motion.wave', legacy: false,
    });
    expect(parseContentPackActionRef('vrma:asset-1')).toMatchObject({ kind: 'vrma', legacy: false });
    expect(parseContentPackActionRef('behavior:behavior.eat-rice')).toMatchObject({ kind: 'behavior' });
    expect(parseContentPackActionRef('pose:pose.bow')).toMatchObject({ kind: 'pose' });
    expect(parseContentPackActionRef('motion:motion-a.vrma')).toMatchObject({
      kind: 'vrma', legacy: true,
    });
    for (const bad of ['desktop:write', 'vrma:', 'vrma:a:b', 'motion.wave', 'procedural: x', '']) {
      expect(parseContentPackActionRef(bad)).toBeNull();
    }
  });

  it('schema 严格拒绝桌面能力、自由字幕/未知动作、越界场景 id、重复 id 与空包', () => {
    expect(() => payload({ requires: ['desktop-write'] })).toThrow(/不允许声明桌面能力/);
    expect(() => payload({ requires: ['desktop-observe'] })).toThrow(/不允许声明桌面能力/);
    expect(() => payload({ requires: ['neuro-link'] })).toThrow(/未知表现通道/);
    expect(() =>
      payload({
        interactions: [
          {
            id: 'pack.sample-hello', triggerKey: 'touch::head::tap', priority: 'normal', cooldownMs: 10,
            actions: [{ type: 'subtitle.show', i18nKey: 'x', durationMs: 10 }],
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      payload({
        interactions: [
          {
            id: 'pack.sample-hello', triggerKey: 'touch::head::tap', priority: 'normal', cooldownMs: 10,
            actions: [{ type: 'controller.tap' }, { type: 'controller.evil' }],
          },
        ],
      }),
    ).toThrow();
    expect(() => payload({ scenes: [{ id: 'scene.not-pack', beats: [{ at: 0, cue: { kind: 'wait', ms: 1 } }] }] })).toThrow(/pack\./);
    expect(() => payload({ actions: ['procedural:motion.wave', 'procedural:motion.wave'] })).toThrow(/重复/);
    expect(() => payload({ actions: [], interactions: [], scenes: [] })).toThrow(/至少声明/);
    expect(() => payload({ actions: ['vrma:forged'], extra: true })).toThrow();
  });

  it('未登记/伪造资产在声明校验中 fail-closed，场景内 motion/behavior 引用同样校验', () => {
    const registry = {
      actions: new Set(['procedural:motion.wave', 'pose:pose.bow', 'behavior:behavior.eat-rice']),
    };
    expect(validateContentPackDeclaration(payload(), registry)).toEqual([]);

    const forged = payload({ actions: ['vrma:forged'] });
    expect(validateContentPackDeclaration(forged, registry)).toContain('未登记的动作资产：vrma:forged');

    const forgedScene = payload({
      scenes: [
        {
          id: 'pack.sample-forged',
          beats: [
            { at: 0, cue: { kind: 'motion', motion: 'vrma:forged' } },
            { at: 10, cue: { kind: 'behavior', behavior: 'behavior.evil' } },
          ],
        },
      ],
    });
    const errors = validateContentPackDeclaration(forgedScene, registry);
    expect(errors.some((item) => item.includes('vrma:forged'))).toBe(true);
    expect(errors.some((item) => item.includes('behavior.evil'))).toBe(true);
  });

  it('缺失能力报告区分 missing 与 degraded，并给出可读原因', () => {
    const value = payload({
      actions: ['procedural:motion.wave', 'vrma:asset-1'],
      scenes: [
        {
          id: 'pack.sample-mixed',
          beats: [
            { at: 0, cue: { kind: 'gesture', gesture: 'nod' } },
            { at: 10, cue: { kind: 'expression', tag: 'joy' } },
          ],
        },
      ],
    });
    const report = assessContentPackAvailability(value, {
      registeredActions: new Set(['procedural:motion.wave']),
      availableChannels: new Set(['body']),
    });
    expect(report.missing).toEqual([
      { kind: 'action', id: 'vrma:asset-1', code: 'asset-missing', message: '缺少动作资产：vrma:asset-1' },
    ]);
    expect(report.degraded).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'channel', id: 'face', code: 'channel-missing' }),
      expect.objectContaining({
        kind: 'interaction', id: 'pack.sample-hello', code: 'channel-missing',
        message: '交互链「pack.sample-hello」缺少能力：face',
      }),
      expect.objectContaining({
        kind: 'scene', id: 'pack.sample-mixed', code: 'channel-missing',
        message: '场景「pack.sample-mixed」缺少能力：face',
      }),
    ]));

    const notPlayable = assessContentPackAvailability(value, {
      registeredActions: new Set(['procedural:motion.wave', 'vrma:asset-1']),
      playableActions: new Set(['procedural:motion.wave']),
    });
    expect(notPlayable.missing).toEqual([]);
    expect(notPlayable.degraded).toContainEqual({
      kind: 'action', id: 'vrma:asset-1', code: 'asset-not-playable', message: '动作当前不可播：vrma:asset-1',
    });
  });

  it('编译 pack.* 交互链并可由统一 Resolver 命中；缺失链返回 null 而不是伪造兜底', () => {
    const value = payload();
    const compiled = compileContentPackInteractions(value.interactions);
    expect(compiled.entries).toEqual([
      {
        id: 'content:pack.sample-hello',
        key: 'touch::head::tap',
        chainId: 'pack.sample-hello',
      },
    ]);
    expect(compiled.chains['pack.sample-hello']).toMatchObject({
      priority: 'normal', cooldownMs: 800,
      actions: [
        { type: 'controller.flashExpression', tag: 'joy', durationMs: 1600 },
        { type: 'controller.playSquash', scaleX: 1.04, scaleY: 0.96, durationMs: 320 },
      ],
    });

    const graph = buildInteractionGraph(compiled.entries);
    const chain = resolveInteraction(
      { kind: 'touch', region: 'head', gesture: 'tap' },
      {
        hour: 12,
        capabilities: { hasTapClip: true, hasSpringBone: false },
        relationshipLevel: 'partner',
        emotionEnabled: true,
        mood: 'normal',
        doNotDisturb: { enabled: false, startHour: 23, endHour: 6 },
      },
      graph,
      compiled.chains,
    );
    expect(chain?.actions.map((action) => action.type)).toEqual([
      'controller.flashExpression', 'controller.playSquash',
    ]);
    expect(chainOf({ chainId: 'pack.missing' }, compiled.chains)).toBeNull();
  });
});
