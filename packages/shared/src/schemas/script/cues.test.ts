import { describe, expect, it } from 'vitest';
import { cueSchema, isM0IgnoredCue, type Cue } from './cues';
import { cueTrack } from './scene';

function cueOf(value: unknown): Cue {
  const result = cueSchema.safeParse(value);
  // 测试夹具非法时直接抛出行路径，便于定位
  if (!result.success) throw new Error(JSON.stringify(result.error.issues));
  return result.data;
}

describe('cueSchema（Cue 契约）', () => {
  it('内置 cue 均可解析，且推导到正确轨道', () => {
    const cues: Array<[unknown, Cue['kind'], string | null]> = [
      [{ kind: 'pose', preset: 'pose.wave', fadeMs: 200 }, 'pose', 'body'],
      [{ kind: 'gesture', gesture: 'nod', intensity: 0.6 }, 'gesture', 'body'],
      [{ kind: 'motion', motion: 'motion:wave.vrma', loop: false }, 'motion', 'body'],
      [{ kind: 'behavior', behavior: 'behavior.lifted' }, 'behavior', 'body'],
      [{ kind: 'prop', prop: 'teacup', action: 'attach' }, 'prop', 'world'],
      [{ kind: 'scene', scene: 'scene.desk-work', action: 'show' }, 'scene', 'world'],
      [{ kind: 'scale', to: 1.5, durationMs: 1200, ease: 'ease-in-out' }, 'scale', 'body'],
      [{ kind: 'expression', tag: 'joy', holdMs: 1200 }, 'expression', 'face'],
      [{ kind: 'look', target: 'camera', weight: 0.8 }, 'look', 'look'],
      [{ kind: 'line', pool: 'head-tap', ms: 2600 }, 'line', 'voice'],
      [{ kind: 'speak', text: '欢迎回来' }, 'speak', 'voice'],
      [{ kind: 'wait', ms: 120 }, 'wait', null],
      [
        { kind: 'branch', if: { flag: 'busy' }, then: [{ kind: 'wait', ms: 0 }] },
        'branch',
        null,
      ],
      [
        {
          kind: 'sequence',
          steps: [
            { at: 0, motion: 'motion.bow' },
            { at: 1200, wait: 400 },
            { at: 1600, pose: 'pose.chin-rest', fadeMs: 200 },
            { at: 2800, gesture: 'nod', intensity: 0.8 },
          ],
          totalMs: 3600,
          interrupt: 'all',
        },
        'sequence',
        'body',
      ],
      [{ kind: 'move', to: { slot: 'center' }, facing: 'camera', durationMs: 1200 }, 'move', 'world'],
      [{ kind: 'camera', preset: 'wide', durationMs: 600 }, 'camera', 'camera'],
      [{ kind: 'prop', prop: 'teacup', action: 'hold' }, 'prop', 'world'],
      [{ kind: 'prop', prop: 'teacup', action: 'give', target: 'actor:ranka' }, 'prop', 'world'],
    ];
    for (const [input, kind, track] of cues) {
      const cue = cueOf(input);
      expect(cue.kind).toBe(kind);
      expect(cueTrack(cue)).toBe(track);
    }
  });

  it('保留 cue 可解析且 M0 标记为忽略', () => {
    const reserved: Cue[] = [
      cueOf({ kind: 'sound', sound: 'chime', volume: 0.5 }),
      cueOf({ kind: 'effect', effect: 'sparkle', params: { count: 3 } }),
      cueOf({ kind: 'emit', event: 'script.done', payload: { ok: true } }),
    ];
    for (const cue of reserved) expect(isM0IgnoredCue(cue)).toBe(true);
    expect(isM0IgnoredCue(cueOf({ kind: 'wait', ms: 10 }))).toBe(false);
    // v6.0 M2：move / camera 已接线，不再进忽略列表
    expect(isM0IgnoredCue(cueOf({ kind: 'move', target: 'random' }))).toBe(false);
    expect(isM0IgnoredCue(cueOf({ kind: 'camera', preset: 'wide' }))).toBe(false);
    // v6.0 M1：sequence 已接线，不再进忽略列表
    expect(
      isM0IgnoredCue(cueOf({ kind: 'sequence', steps: [{ at: 0, pose: 'pose.wave' }], totalMs: 1000 })),
    ).toBe(false);
  });

  it('v6.0 M1：动作方向变体可解析，非法方向被拒绝', () => {
    const cue = cueOf({ kind: 'motion', motion: 'motion.point', direction: 'left' });
    expect(cue.kind).toBe('motion');
    if (cue.kind === 'motion') expect(cue.direction).toBe('left');
    expect(cueSchema.safeParse({ kind: 'motion', motion: 'motion.point', direction: 'back' }).success).toBe(
      false,
    );
    const sequence = cueOf({
      kind: 'sequence',
      steps: [{ at: 0, motion: 'motion.point', direction: 'right' }],
      totalMs: 1000,
    });
    expect(sequence.kind).toBe('sequence');
    if (sequence.kind === 'sequence') expect(sequence.steps[0]?.direction).toBe('right');
  });

  it('branch 递归嵌套（含条件与 else）', () => {
    const cue = cueOf({
      kind: 'branch',
      if: { all: [{ level: { min: 'partner' } }, { not: { flag: 'sleeping' } }] },
      then: [
        {
          kind: 'branch',
          if: { mood: ['good', 'normal'] },
          then: [{ kind: 'speak', pool: 'cheer' }],
          else: [{ kind: 'expression', tag: 'sadness' }],
        },
      ],
      else: [{ kind: 'line', pool: 'ambient' }],
    });
    expect(cue.kind).toBe('branch');
    if (cue.kind === 'branch') {
      expect(cue.then[0]?.kind).toBe('branch');
      expect(cue.else?.[0]?.kind).toBe('line');
    }
  });

  it('拒绝非法参数并给出错误路径', () => {
    expect(cueSchema.safeParse({ kind: 'dance' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'wait', ms: -1 }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'gesture', gesture: 'wave' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'expression', tag: 'happy' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'look', target: 'left' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'line', pool: 'unknown-pool' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'speak', text: 42 }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'motion', motion: '   ' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'behavior', behavior: '  ' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'prop', prop: '   ', action: 'attach' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'prop', prop: 'teacup', action: 'throw' }).success).toBe(
      false,
    );
    expect(cueSchema.safeParse({ kind: 'scene', scene: 'scene.desk-work', action: 'open' }).success).toBe(
      false,
    );
    // v6.11：缩放目标与过渡时长边界
    expect(cueSchema.safeParse({ kind: 'scale', to: 2 }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'scale', to: 0.4 }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'scale', to: 1.2, durationMs: 6000 }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'scale', to: 1.2, ease: 'bounce' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'gesture', gesture: 'tilt', intensity: 2 }).success).toBe(
      false,
    );
    // v6.0 M0：sequence / move / camera / 道具交互的边界
    expect(
      cueSchema.safeParse({
        kind: 'sequence',
        steps: [
          { at: 100, pose: 'pose.wave' },
          { at: 100, gesture: 'nod' },
        ],
        totalMs: 1000,
      }).success,
    ).toBe(false);
    expect(
      cueSchema.safeParse({ kind: 'sequence', steps: [{ at: 500, pose: 'pose.wave' }], totalMs: 400 })
        .success,
    ).toBe(false);
    expect(
      cueSchema.safeParse({
        kind: 'sequence',
        steps: [{ at: 0, motion: 'motion.bow', pose: 'pose.wave' }],
        totalMs: 1000,
      }).success,
    ).toBe(false);
    expect(
      cueSchema.safeParse({ kind: 'sequence', steps: [{ at: 0 }], totalMs: 1000 }).success,
    ).toBe(false);
    expect(cueSchema.safeParse({ kind: 'move' }).success).toBe(false);
    expect(
      cueSchema.safeParse({ kind: 'move', target: 'center', to: { slot: 'center' } }).success,
    ).toBe(false);
    expect(cueSchema.safeParse({ kind: 'move', to: { x: 0, z: 6 } }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'camera', preset: 'dolly' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'camera', preset: 'close' }).success).toBe(false);
    expect(cueSchema.safeParse({ kind: 'prop', prop: 'teacup', action: 'give' }).success).toBe(false);
    expect(
      cueSchema.safeParse({
        kind: 'prop',
        prop: 'stool',
        action: 'hold',
        pair: { base: 'stool', on: 'stool' },
      }).success,
    ).toBe(false);

    const nested = cueSchema.safeParse({
      kind: 'branch',
      if: { flag: 'busy' },
      then: [{ kind: 'wait', ms: 'soon' }],
    });
    expect(nested.success).toBe(false);
    if (!nested.success) expect(nested.error.issues[0]?.path).toEqual(['then', 0, 'ms']);
  });
});
