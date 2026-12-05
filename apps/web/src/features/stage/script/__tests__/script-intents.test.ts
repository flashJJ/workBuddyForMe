import { describe, expect, it } from 'vitest';
import type { Cue } from '@wbfm/shared/schemas';
import { buildScriptCast } from '../script-cast';
import { cueToIntents } from '../../session/script-intents';

const cast = buildScriptCast(['actor:xuetuan']);

describe('v6.13 M2：cue → 意图 fail-closed', () => {
  it('未登记道具直接降级，不生成写入载荷', () => {
    const [intent] = cueToIntents({ kind: 'prop', prop: 'not-a-prop', action: 'hold' } as Cue, cast, 0);
    expect(intent).toMatchObject({ channel: 'prop', degraded: { reason: 'prop:not-a-prop' } });
    expect(intent?.payload).toBeUndefined();
  });

  it('未解析的客串演员按 guest 记降级', () => {
    const [intent] = cueToIntents(
      { kind: 'motion', motion: 'motion.clap', actor: 'guest:ghost' } as Cue,
      cast,
      0,
    );
    expect(intent?.degraded?.reason).toBe('guest:ghost');
  });

  it('可执行动作带槽位与动作载荷，交由会话 writer 落地', () => {
    const [intent] = cueToIntents({ kind: 'motion', motion: 'motion.clap' } as Cue, cast, 10);
    expect(intent).toMatchObject({
      channel: 'body',
      regions: ['upperBody'],
      payload: { slot: 'center', cue: { kind: 'motion', id: 'motion.clap' } },
    });
  });

  it('道具/缩放/镜头/音频载荷齐全', () => {
    const [prop] = cueToIntents({ kind: 'prop', prop: 'teacup', action: 'hold' } as Cue, cast, 0);
    expect(prop?.payload).toMatchObject({ slot: 'center', label: 'hold:teacup' });

    const [scale] = cueToIntents({ kind: 'scale', to: 1.2, durationMs: 500 } as Cue, cast, 0);
    expect(scale?.payload).toMatchObject({ slot: 'center', to: 1.2, options: { durationMs: 500 } });

    const [camera] = cueToIntents({ kind: 'camera', preset: 'wide' } as Cue, cast, 0);
    expect(camera?.payload).toMatchObject({ preset: 'wide', target: null });

    const [sound] = cueToIntents({ kind: 'sound', sound: 'bgm.calm', volume: 0.2 } as Cue, cast, 0);
    expect(sound?.payload).toMatchObject({ sound: 'bgm.calm', volume: 0.2 });
  });

  it('v6.14 M3：客串可作为镜头目标（特写），未登记客串进降级', () => {
    const guestCast = buildScriptCast(
      ['actor:xuetuan', 'guest:neighbor'],
      [{ id: 'neighbor', model: 'vrm:builtin:feibi' }],
    );
    const [camera] = cueToIntents(
      { kind: 'camera', preset: 'close', target: 'guest:neighbor' } as Cue,
      guestCast,
      0,
    );
    expect(camera?.payload).toMatchObject({ preset: 'close', target: 'guest1' });

    const [missing] = cueToIntents(
      { kind: 'camera', preset: 'close', target: 'guest:ghost' } as Cue,
      guestCast,
      0,
    );
    expect(missing?.degraded?.reason).toBe('guest:ghost');
  });

  it('v6.17：镜头对准道具时解析到持有/渲染席位', () => {
    const [camera] = cueToIntents(
      { kind: 'camera', preset: 'close', target: 'prop:teacup' } as Cue,
      cast,
      0,
      'script',
      { propSlot: () => 'right' },
    );
    expect(camera?.payload).toMatchObject({ preset: 'close', target: 'right' });
    expect(camera?.degraded).toBeUndefined();
  });

  it('v6.17：道具未登记/当前不在场都降级，不静默改目标', () => {
    const [unknown] = cueToIntents(
      { kind: 'camera', preset: 'close', target: 'prop:ghost' } as Cue,
      cast,
      0,
      'script',
      { propSlot: () => 'center' },
    );
    expect(unknown?.degraded?.reason).toBe('prop:ghost');
    expect(unknown?.payload).toBeUndefined();

    const [absent] = cueToIntents(
      { kind: 'camera', preset: 'close', target: 'prop:teacup' } as Cue,
      cast,
      0,
      'script',
      { propSlot: () => null },
    );
    expect(absent?.degraded?.reason).toBe('prop:absent:teacup');
    expect(absent?.payload).toBeUndefined();

    const [noResolver] = cueToIntents(
      { kind: 'camera', preset: 'close', target: 'prop:teacup' } as Cue,
      cast,
      0,
    );
    expect(noResolver?.degraded?.reason).toBe('prop:absent:teacup');
  });

  it('B-104：道具/缩放的未知 actor 进降级，不静默顶替默认席位', () => {
    const [scale] = cueToIntents(
      { kind: 'scale', to: 1.2, actor: 'actor:ghost' } as Cue,
      cast,
      0,
    );
    expect(scale?.degraded?.reason).toBe('actor:actor:ghost');
    expect(scale?.payload).toBeUndefined();

    const [prop] = cueToIntents(
      { kind: 'prop', prop: 'teacup', action: 'hold', actor: 'actor:ghost' } as Cue,
      cast,
      0,
    );
    expect(prop?.degraded?.reason).toBe('actor:actor:ghost');
    expect(prop?.payload).toBeUndefined();

    // give 的接收者未知同样降级，不落到默认席位
    const [give] = cueToIntents(
      { kind: 'prop', prop: 'teacup', action: 'give', actor: 'actor:xuetuan', target: 'actor:ghost' } as Cue,
      cast,
      0,
    );
    expect(give?.degraded?.reason).toBe('actor:actor:ghost');
    expect(give?.payload).toBeUndefined();
  });
});
