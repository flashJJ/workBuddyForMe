import { describe, expect, it } from 'vitest';
import { BEAT_MAX_MS, type Beat, type Cue, type Scene } from '@wbfm/shared/schemas';
import type { MotionContent } from '../../animation';
import { validateScene, validateScenes } from './validate';

function scene(id: string, beats: Beat[]): Scene {
  return { id, triggers: [], priority: 2, cooldownMs: 0, interrupt: 'all', beats };
}

function cue(value: unknown): Cue {
  return value as Cue;
}

describe('剧本白名单校验（P8.1 前置）', () => {
  it('保留已注册原语，剔除未知 pose/behavior/motion/pool/prop', () => {
    const result = validateScene(
      scene('test.scene', [
        { at: 0, cue: cue({ kind: 'behavior', behavior: 'behavior.bow' }) },
        { at: 0, cue: cue({ kind: 'pose', preset: 'stand' }) },
        { at: 0, cue: cue({ kind: 'prop', prop: 'teacup', action: 'attach' }) },
        { at: 1, cue: cue({ kind: 'behavior', behavior: 'behavior.missing' }) },
        { at: 2, cue: cue({ kind: 'motion', motion: 'motion.missing' }) },
        { at: 3, cue: cue({ kind: 'line', pool: 'missing-pool' }) },
        { at: 4, cue: cue({ kind: 'prop', prop: 'table', action: 'attach' }) },
      ]),
    );

    expect(result.scene.beats).toHaveLength(3);
    expect(result.dropped).toHaveLength(4);
    expect(result.dropped.join('\n')).toContain('behavior.missing');
    expect(result.dropped.join('\n')).toContain('道具动作与类型不匹配');
  });

  it('内部/procedural 与显式 VRMA motion:/vrma: 区分，空引用拒绝', () => {
    const result = validateScene(
      scene('test.scene', [
        { at: 0, cue: cue({ kind: 'motion', motion: 'motion.wave' }) },
        { at: 0, cue: cue({ kind: 'motion', motion: 'procedural:motion.wave' }) },
        { at: 0, cue: cue({ kind: 'motion', motion: 'motion:foo.vrma' }) },
        { at: 0, cue: cue({ kind: 'motion', motion: 'vrma:wave-01' }) },
        { at: 0, cue: cue({ kind: 'motion', motion: 'vrma:' }) },
        { at: 0, cue: cue({ kind: 'motion', motion: 'procedural:missing.wave' }) },
      ]),
    );
    expect(result.scene.beats).toHaveLength(4);
    expect(result.dropped).toHaveLength(2);
  });

  it('v4.0：内容包姿势/动作按注入快照通过白名单', () => {
    const content: MotionContent = {
      version: 'packs:test',
      poses: [{ id: 'pack.pose.wave', mask: { include: ['rightArm'] }, bones: {} }],
      motions: [
        {
          id: 'pack.motion.wave',
          durationMs: 1000,
          keys: [{ at: 0, pose: 'pack.pose.wave' }],
        },
      ],
      behaviors: [],
    };
    const result = validateScene(
      scene('pack.scene', [
        { at: 0, cue: cue({ kind: 'pose', preset: 'pack.pose.wave' }) },
        { at: 1, cue: cue({ kind: 'motion', motion: 'pack.motion.wave' }) },
        { at: 2, cue: cue({ kind: 'pose', preset: 'pose.idle-body' }) },
      ]),
      { content },
    );
    expect(result.scene.beats).toHaveLength(2);
    expect(result.dropped.join('\n')).toContain('pose.idle-body');
  });

  it('branch 递归清洗；全空时整条丢弃', () => {
    const partial = validateScene(
      scene('test.scene', [
        {
          at: 0,
          cue: cue({
            kind: 'branch',
            if: { flag: 'busy' },
            then: [{ kind: 'behavior', behavior: 'behavior.missing' }],
            else: [{ kind: 'wait', ms: 10 }],
          }),
        },
      ]),
    );
    const branch = partial.scene.beats[0]?.cue;
    expect(branch?.kind).toBe('branch');
    if (branch?.kind === 'branch') {
      expect(branch.then).toHaveLength(0);
      expect(branch.else).toHaveLength(1);
    }

    const empty = validateScene(
      scene('test.scene', [
        {
          at: 0,
          cue: cue({
            kind: 'branch',
            if: { flag: 'busy' },
            then: [{ kind: 'behavior', behavior: 'behavior.missing' }],
          }),
        },
      ]),
    );
    expect(empty.scene.beats).toHaveLength(0);
    expect(empty.dropped.join('\n')).toContain('branch 无合法 cue');
  });

  it('validateScenes 汇总所有场景的丢弃原因', () => {
    const result = validateScenes([
      scene('a', [{ at: 0, cue: cue({ kind: 'behavior', behavior: 'behavior.missing' }) }]),
      scene('b', [{ at: 0, cue: cue({ kind: 'wait', ms: 10 }) }]),
    ]);
    expect(result.scenes.map((item) => item.id)).toEqual(['a', 'b']);
    // a：非法 behavior + 清洗后无合法 beat 两条原因；b 的 wait 合法
    expect(result.dropped).toHaveLength(2);
    expect(result.dropped.join('\n')).toContain('behavior.missing');
    expect(result.dropped.join('\n')).toContain('a: 无合法 beat');
  });

  it('Gate：合法原语全部保留，非法原语 100% 拦截', () => {
    const valid: Cue[] = [
      { kind: 'pose', preset: 'squash' },
      { kind: 'gesture', gesture: 'nod' },
      { kind: 'motion', motion: 'motion.wave' },
      { kind: 'behavior', behavior: 'behavior.bow' },
      { kind: 'prop', prop: 'teacup', action: 'attach' },
      { kind: 'expression', tag: 'joy', holdMs: 1000 },
      { kind: 'look', target: 'camera', weight: 0.5 },
      { kind: 'line', pool: 'head-tap' },
      { kind: 'speak', text: '早安' },
      { kind: 'wait', ms: 200 },
    ];
    const invalid: Cue[] = [
      cue({ kind: 'pose', preset: 'missing-pose' }),
      cue({ kind: 'gesture', gesture: 'missing-gesture' }),
      cue({ kind: 'motion', motion: 'motion.missing' }),
      cue({ kind: 'behavior', behavior: 'behavior.missing' }),
      cue({ kind: 'prop', prop: 'missing-prop', action: 'attach' }),
      cue({ kind: 'expression', tag: 'missing-expression' }),
      cue({ kind: 'look', target: 'missing-target' }),
      cue({ kind: 'line', pool: 'missing-pool' }),
      cue({ kind: 'speak', text: '   ' }),
      cue({ kind: 'wait', ms: -1 }),
    ];
    const result = validateScene(
      scene('gate.scene', [
        ...valid.map((item, index) => ({ at: index, cue: item })),
        ...invalid.map((item, index) => ({ at: valid.length + index, cue: item })),
      ]),
    );
    expect(result.scene.beats).toHaveLength(valid.length);
    expect(result.dropped).toHaveLength(invalid.length);
  });

  it('时间约束：乱序排序、beat 超界与时长/权重越界丢弃', () => {
    const result = validateScene(
      scene('timing.scene', [
        { at: 50, cue: cue({ kind: 'expression', tag: 'joy', holdMs: 60_001 }) },
        { at: 10, cue: cue({ kind: 'look', target: 'camera', weight: 1.5 }) },
        { at: 20, cue: cue({ kind: 'gesture', gesture: 'nod', intensity: -0.1 }) },
        { at: 30, cue: cue({ kind: 'line', pool: 'head-tap', ms: 60_001 }) },
        { at: BEAT_MAX_MS + 1, cue: cue({ kind: 'look', target: 'camera' }) },
        { at: 40, cue: cue({ kind: 'wait', ms: 600_001 }) },
        { at: 60, cue: cue({ kind: 'look', target: 'camera' }) },
      ]),
    );

    expect(result.scene.beats).toHaveLength(1);
    expect(result.scene.beats[0]?.at).toBe(60);
    const reasons = result.dropped.join('\n');
    expect(reasons).toContain('beats 乱序');
    expect(reasons).toContain('expression holdMs');
    expect(reasons).toContain('look weight');
    expect(reasons).toContain('gesture intensity');
    expect(reasons).toContain('line ms');
    expect(reasons).toContain('beat at');
    expect(reasons).toContain('wait ms');
  });

  it('v6.0：sequence 步骤走同一套白名单，v2 道具动作按类型校验', () => {
    const result = validateScene(
      scene('v2.scene', [
        {
          at: 0,
          cue: cue({
            kind: 'sequence',
            steps: [
              { at: 0, pose: 'stand' },
              { at: 100, motion: 'motion.wave' },
              { at: 200, gesture: 'nod' },
            ],
            totalMs: 1000,
          }),
        },
        {
          at: 1,
          cue: cue({ kind: 'sequence', steps: [{ at: 0, pose: 'missing-pose' }], totalMs: 500 }),
        },
        { at: 2, cue: cue({ kind: 'prop', prop: 'teacup', action: 'use' }) },
        {
          at: 3,
          cue: cue({
            kind: 'prop',
            prop: 'teacup',
            action: 'hold',
            pair: { base: 'teacup', on: 'missing-prop' },
          }),
        },
        { at: 4, cue: cue({ kind: 'prop', prop: 'table', action: 'hold' }) },
        { at: 5, cue: cue({ kind: 'camera', preset: 'wide' }) },
      ]),
    );

    // 合法：sequence、手持 use、camera
    expect(result.scene.beats).toHaveLength(3);
    const reasons = result.dropped.join('\n');
    expect(reasons).toContain('steps[0]');
    expect(reasons).toContain('missing-prop');
    expect(reasons).toContain('道具动作与类型不匹配 table/hold');
  });

  it('M2：move 坐标超出可行走区域被剔除，槽位与镜头保留', () => {
    const result = validateScene(
      scene('move.scene', [
        { at: 0, cue: cue({ kind: 'move', to: { slot: 'left' } }) },
        { at: 1, cue: cue({ kind: 'move', to: { x: 3.2, z: 0 } }) },
        { at: 2, cue: cue({ kind: 'camera', preset: 'wide' }) },
      ]),
    );
    expect(result.scene.beats).toHaveLength(2);
    expect(result.dropped.join('\n')).toContain('走位目标越界');
  });

  it('T1.5：sequence 个别步骤缺失时降级为剩余首步并记录原因', () => {
    const result = validateScene(
      scene('recover.scene', [
        {
          at: 0,
          cue: cue({
            kind: 'sequence',
            steps: [
              { at: 0, motion: 'motion.missing' },
              { at: 100, gesture: 'nod' },
              { at: 200, pose: 'stand' },
            ],
            totalMs: 800,
          }),
        },
      ]),
    );
    const sequence = result.scene.beats[0]?.cue;
    expect(sequence?.kind).toBe('sequence');
    if (sequence?.kind === 'sequence') {
      expect(sequence.steps.map((step) => step.gesture ?? step.pose)).toEqual(['nod', 'stand']);
    }
    expect(result.dropped.join('\n')).toContain('steps[0]');
    expect(result.dropped.join('\n')).toContain('motion.missing');
  });

  it('清洗后没有合法 beat 时记录原因', () => {
    const result = validateScene(
      scene('empty.scene', [
        { at: 0, cue: cue({ kind: 'behavior', behavior: 'behavior.missing' }) },
      ]),
    );
    expect(result.scene.beats).toHaveLength(0);
    expect(result.dropped.join('\n')).toContain('无合法 beat');
  });
});
