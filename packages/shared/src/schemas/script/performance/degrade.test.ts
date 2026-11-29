import { describe, expect, it } from 'vitest';
import type { Cue, SequenceCue } from '../cues';
import { degradeCue, isCueSupported } from './degrade';

const sequence: SequenceCue = {
  kind: 'sequence',
  steps: [
    { at: 0, motion: 'motion.bow' },
    { at: 400, pose: 'pose.chin-rest' },
    { at: 800, gesture: 'nod', intensity: 0.6 },
  ],
  totalMs: 1600,
};

describe('degradeCue（Live2D / 2D 舞台 / 无形象）', () => {
  it('VRM 原样保留所有 cue', () => {
    for (const cue of [
      { kind: 'pose', preset: 'pose.wave' },
      { kind: 'move', to: { slot: 'center' } },
      { kind: 'camera', preset: 'wide' },
      sequence,
    ] as Cue[]) {
      const result = degradeCue(cue, 'vrm');
      expect(result.cue).toBe(cue);
      expect(result.reason).toBeNull();
    }
  });

  it('Live2D 保留轻量 cue，sequence 降级，空间/道具交互忽略', () => {
    expect(degradeCue({ kind: 'pose', preset: 'pose.wave' }, 'live2d').cue).not.toBeNull();
    expect(degradeCue({ kind: 'look', target: 'camera' }, 'live2d').cue).not.toBeNull();

    const downgraded = degradeCue(sequence, 'live2d');
    // motion 步骤不可执行，取第一个姿势步骤
    expect(downgraded.cue).toMatchObject({ kind: 'pose', preset: 'pose.chin-rest' });
    expect(downgraded.reason).toContain('降级');

    expect(degradeCue({ kind: 'move', to: { slot: 'center' } }, 'live2d').cue).toBeNull();
    expect(degradeCue({ kind: 'camera', preset: 'wide' }, 'live2d').cue).toBeNull();
    expect(degradeCue({ kind: 'prop', prop: 'teacup', action: 'hold' }, 'live2d').cue).toBeNull();
  });

  it('Live2D 的 sequence 没有姿势/手势时整体忽略', () => {
    const result = degradeCue(
      { ...sequence, steps: [{ at: 0, motion: 'motion.bow' }] } satisfies SequenceCue,
      'live2d',
    );
    expect(result.cue).toBeNull();
    expect(result.reason).toContain('没有 Live2D 可执行');
  });

  it('2D 舞台只忽略 move / camera，sequence 与道具交互保留', () => {
    expect(degradeCue({ kind: 'move', to: { slot: 'center' } }, 'stage2d').cue).toBeNull();
    expect(degradeCue({ kind: 'camera', preset: 'wide' }, 'stage2d').cue).toBeNull();
    expect(degradeCue(sequence, 'stage2d').cue).toBe(sequence);
    expect(degradeCue({ kind: 'prop', prop: 'teacup', action: 'use' }, 'stage2d').cue).not.toBeNull();
  });

  it('无形象后端忽略全部 cue；isCueSupported 与降级结果一致', () => {
    const cue: Cue = { kind: 'pose', preset: 'pose.wave' };
    expect(degradeCue(cue, 'none').cue).toBeNull();
    expect(isCueSupported(cue, 'none')).toBe(false);
    expect(isCueSupported(cue, 'vrm')).toBe(true);
    expect(isCueSupported(sequence, 'live2d')).toBe(true);
  });
});
