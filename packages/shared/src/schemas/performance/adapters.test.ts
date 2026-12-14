import { describe, expect, it } from 'vitest';
import type { Cue } from '../script/cues/contracts';
import type { PetPerformanceAction } from '../pet/performance/directives';
import type { InteractionAction } from '../interaction/interaction-actions';
import { adaptCueToIntent, adaptInteractionActionToIntent, adaptPetActionToIntent } from './adapters';

const ctx = {
  intentId: 'intent-1', actorId: 'actor:xuetuan', sceneId: 'scene-1', runId: 'run-1',
  requestId: 'request-1', activityId: 'activity-1', generation: 3, createdAt: 1000,
};

describe('legacy protocol adapters', () => {
  it('Cue 保留原 payload/actor/at，并映射到表现通道', () => {
    const cue: Cue = {
      kind: 'prop', prop: 'chair', action: 'sit', actor: 'actor:feibi', at: 0,
    } as Cue;
    const result = adaptCueToIntent(cue, ctx);
    expect(result?.intent).toMatchObject({
      intentId: 'intent-1', source: 'script', actorId: 'actor:feibi',
      sceneId: 'scene-1', runId: 'run-1', requestId: 'request-1', activityId: 'activity-1',
      kind: 'prop', channels: ['prop'], generation: 3, createdAt: 1000,
    });
    expect(result?.intent.payload).toBe(cue);
  });

  it('wait/branch/effect/emit 不伪造成可执行 Intent', () => {
    for (const cue of [
      { kind: 'wait', ms: 100 },
      { kind: 'branch', if: { kind: 'true' }, then: [] },
      { kind: 'effect', effect: 'x' },
      { kind: 'emit', event: 'x' },
    ] as Cue[]) {
      expect(adaptCueToIntent(cue, ctx)).toBeNull();
    }
  });

  it('覆盖 Cue 全部可映射表现 kind；sound 标记旧运行时忽略', () => {
    const cases: Array<[string, string[]]> = [
      ['pose', ['body']], ['gesture', ['body']], ['motion', ['body']], ['behavior', ['body']],
      ['expression', ['face']], ['look', ['gaze']], ['line', ['subtitle']], ['speak', ['subtitle']],
      ['prop', ['prop']], ['scene', ['scene']], ['scale', ['scale']], ['move', ['root-local']],
      ['camera', ['camera']], ['sound', ['audio']],
    ];
    for (const [kind, channels] of cases) {
      const cue = { kind } as Cue;
      const result = adaptCueToIntent(cue, { ...ctx, intentId: `cue-${kind}` });
      expect(result?.intent.channels, kind).toEqual(channels);
      expect(result?.intent.payload, kind).toBe(cue);
      if (kind === 'sound') expect(result?.warnings).toContain('legacy-cue-runtime-ignored:sound');
    }
  });

  it('Pet say 的文本、时长、表情和 requestId 原样保留', () => {
    const action: PetPerformanceAction = {
      kind: 'say', text: '你好', durationMs: 2400, expression: 'joy', tts: false,
    };
    const result = adaptPetActionToIntent(action, ctx)!;
    expect(result.intent.payload).toBe(action);
    expect(result.intent.channels).toEqual(['subtitle', 'face']);
    expect(result.intent.requestId).toBe('request-1');
    expect(result.intent.payload).toMatchObject({ durationMs: 2400, expression: 'joy', tts: false });
    expect(result.warnings).toContain('say-expression-remains-in-payload');
  });

  it('Interaction 生命周期返回 null，subtitle/expression 保留 i18n 引用', () => {
    expect(adaptInteractionActionToIntent({ type: 'interaction.start', kind: 'head-touch' }, ctx)).toBeNull();
    const action: InteractionAction = { type: 'subtitle.pick', pool: 'head-tap', durationMs: 3000 };
    const result = adaptInteractionActionToIntent(action, ctx);
    expect(result?.intent.channels).toEqual(['subtitle']);
    expect(result?.intent.payload).toBe(action);
  });

  it('sequence 不由单一 body Intent 表示，非法/未知输入 fail-closed', () => {
    const sequence = {
      kind: 'sequence', totalMs: 1000, steps: [{ at: 0, gesture: 'nod' }],
    } as unknown as Cue;
    expect(adaptCueToIntent(sequence, ctx)).toBeNull();
    expect(adaptCueToIntent(null as never, ctx)).toBeNull();
    expect(adaptCueToIntent({ kind: 'toString' } as never, ctx)).toBeNull();
    expect(adaptPetActionToIntent({ kind: 'sequence' } as never, ctx)).toBeNull();
    expect(adaptPetActionToIntent(null as never, ctx)).toBeNull();
    expect(adaptInteractionActionToIntent({ type: 'unknown.event' } as never, ctx)).toBeNull();
    expect(adaptInteractionActionToIntent(null as never, ctx)).toBeNull();
    expect(adaptInteractionActionToIntent({ type: 'toString' } as never, ctx)).toBeNull();
  });

  it('touch 交互使用 interaction 优先级；face/subtitle 同通道仍按优先级抢占', () => {
    const result = adaptInteractionActionToIntent({ type: 'controller.tap' }, ctx);
    expect(result?.intent.source).toBe('touch');
    expect(result?.intent.priority).toBe(12);
    expect(adaptInteractionActionToIntent({
      type: 'controller.flashExpression', tag: 'joy', durationMs: 1000,
    }, ctx)?.intent.interruptPolicy).toBe('preempt');
    expect(adaptInteractionActionToIntent({
      type: 'subtitle.pick', pool: 'head-tap',
    }, ctx)?.intent.interruptPolicy).toBe('preempt');
    expect(adaptPetActionToIntent({ kind: 'say', text: '保留并行' }, ctx)?.intent.interruptPolicy).toBe('parallel');
    expect(adaptPetActionToIntent({ kind: 'expression', tag: 'joy' }, ctx)?.intent.interruptPolicy).toBe('parallel');
    expect(adaptCueToIntent({ kind: 'expression', tag: 'joy', at: 0 } as Cue, ctx)?.intent.interruptPolicy).toBe('parallel');
    expect(adaptCueToIntent({ kind: 'line', pool: 'ambient', at: 0 } as Cue, ctx)?.intent.interruptPolicy).toBe('parallel');
  });

  it.each([
    [{ kind: 'say', text: '你好', durationMs: 2400 }, ['subtitle']],
    [{ kind: 'expression', tag: 'joy', holdMs: 900 }, ['face']],
    [{ kind: 'motion', id: 'motion.wave', loop: true, fadeMs: 200 }, ['body']],
    [{ kind: 'pose', id: 'pose.wave', holdMs: 1200 }, ['body']],
    [{ kind: 'prop', prop: 'cup', action: 'hold', hand: 'right' }, ['prop']],
    [{ kind: 'move', to: { x: 0.2, z: 0.1 }, durationMs: 900 }, ['root-local']],
    [{ kind: 'camera', preset: 'close', durationMs: 1000 }, ['camera']],
    [{ kind: 'lighting', preset: 'warm' }, ['lighting']],
  ] as const)('pet action %s 保留 payload/参数并映射 %s', (action, channels) => {
    const result = adaptPetActionToIntent(action as PetPerformanceAction, {
      ...ctx, intentId: `intent-${action.kind}`,
    });
    expect(result).not.toBeNull();
    expect(result?.intent.channels).toEqual(channels);
    expect(result?.intent.payload).toBe(action);
    expect(result?.intent.requestId).toBe('request-1');
    expect(result?.intent.actorId).toBe('actor:xuetuan');
  });

  it('pet 通道与旧占用投影一致：座椅占 prop/root/body，普通 say 仅 subtitle', () => {
    const sit = adaptPetActionToIntent({ kind: 'prop', prop: 'chair', action: 'sit' }, ctx);
    expect(sit?.intent.channels).toEqual(['prop', 'root-local', 'body']);
    const say = adaptPetActionToIntent({ kind: 'say', text: '你好' }, ctx);
    expect(say?.intent.channels).toEqual(['subtitle']);
  });

  it('覆盖 Interaction 全部表现动作，生命周期事件不生成 Intent', () => {
    const cases: InteractionAction[] = [
      { type: 'controller.playSquash' },
      { type: 'controller.flashExpression', tag: 'joy', durationMs: 900 },
      { type: 'controller.setExpression', tag: 'joy' },
      { type: 'controller.tap' },
      { type: 'subtitle.show', i18nKey: 'pet.subtitle.listening' },
      { type: 'subtitle.pick', pool: 'head-tap' },
    ];
    const channels = cases.map((action) => adaptInteractionActionToIntent(action, ctx)?.intent.channels);
    expect(channels).toEqual([
      ['scale'], ['face'], ['face'], ['body'], ['subtitle'], ['subtitle'],
    ]);
    expect(adaptInteractionActionToIntent({ type: 'interaction.end' }, ctx)).toBeNull();
  });

  it('剥离模型 payload 中的可信授权字段并记录 warning', () => {
    const action = {
      kind: 'move', to: { x: 0.2, z: 0 }, approved: true, ticketId: 'ticket-1',
    } as unknown as PetPerformanceAction;
    const result = adaptPetActionToIntent(action, ctx)!;
    expect(result.intent.payload).not.toHaveProperty('approved');
    expect(result.intent.payload).not.toHaveProperty('ticketId');
    expect(result.intent).not.toHaveProperty('approved');
    expect(result.warnings).toEqual(expect.arrayContaining([
      'removed-top-level-untrusted:approved', 'removed-top-level-untrusted:ticketId',
    ]));
  });
});
