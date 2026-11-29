import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CROSSFADE_MS,
  buildTransitionMatrix,
  decideTransition,
  limbsOverlap,
} from './transitions';

describe('身体过渡矩阵（M1 T1.2）', () => {
  it('同肢体 → 串行 crossfade，默认 120ms', () => {
    expect(decideTransition({ at: 0, limbs: ['arms'] }, { at: 400, limbs: ['arms'] })).toEqual({
      mode: 'crossfade',
      fadeMs: DEFAULT_CROSSFADE_MS,
    });
    expect(DEFAULT_CROSSFADE_MS).toBe(120);
  });

  it('不同肢体 → 并行，不互相淡出', () => {
    expect(decideTransition({ at: 0, limbs: ['arms'] }, { at: 200, limbs: ['torso'] })).toEqual({
      mode: 'parallel',
      fadeMs: 0,
    });
    expect(decideTransition({ at: 0, limbs: ['head'] }, { at: 200, limbs: ['legs'] }).mode).toBe(
      'parallel',
    );
  });

  it('手臂 / 躯干 / 头组合矩阵：重叠肢体才 crossfade', () => {
    const matrix = buildTransitionMatrix([
      { at: 0, limbs: ['arms', 'torso'] },
      { at: 400, limbs: ['head'] },
      { at: 800, limbs: ['head', 'torso'] },
      { at: 1200, limbs: ['arms'] },
    ]);
    expect(matrix.map((item) => item.mode)).toEqual(['parallel', 'crossfade', 'parallel']);
    expect(matrix.map((item) => item.fadeMs)).toEqual([0, DEFAULT_CROSSFADE_MS, 0]);
  });

  it('limbsOverlap 对空集合与多肢体都稳定', () => {
    expect(limbsOverlap(['arms'], ['arms', 'head'])).toBe(true);
    expect(limbsOverlap(['arms'], ['legs'])).toBe(false);
    expect(limbsOverlap([], ['head'])).toBe(false);
  });
});
