import { describe, expect, it } from 'vitest';
import { MOTIONS } from '../../motions';
import { POSES } from '../../poses';
import { MotionLibrary } from '../../motion';
import { resolveTransitionExecutor } from '../../adapters/vrm-executors';

const poseIds = new Set(POSES.map((pose) => pose.id));

describe('动效库：动作定义校验', () => {
  it('每个动作的姿势都存在、时间递增且在时长内', () => {
    for (const motion of MOTIONS) {
      expect(motion.keys.length, motion.id).toBeGreaterThan(0);
      let last = -1;
      for (const key of motion.keys) {
        expect(poseIds.has(key.pose), `${motion.id}: 缺少姿势 ${key.pose}`).toBe(true);
        expect(key.at, `${motion.id}: 关键帧时间未递增`).toBeGreaterThan(last);
        expect(key.at, `${motion.id}: 关键帧超出时长`).toBeLessThanOrEqual(motion.durationMs);
        last = key.at;
      }
    }
  });

  it('动作首尾不使用空姿势，避免绑定 T-pose 泄露', () => {
    for (const motion of MOTIONS) {
      expect(motion.keys[0]?.pose, motion.id).not.toBe('pose.stance-neutral');
      expect(motion.keys.at(-1)?.pose, motion.id).not.toBe('pose.stance-neutral');
    }
  });
});

describe('v6.0 M1：动作方向变体', () => {
  const library = new MotionLibrary(MOTIONS);

  it('left / front 解析到变体，right 缺向回退基础动作', () => {
    expect(library.resolve('motion.point', 'left')?.id).toBe('motion.point-left');
    expect(library.resolve('motion.point', 'front')?.id).toBe('motion.point-front');
    expect(library.resolve('motion.point', 'right')?.id).toBe('motion.point');
    expect(library.resolve('motion.point')?.id).toBe('motion.point');
    expect(library.resolve('motion.missing', 'left')).toBeUndefined();
  });

  it('每个方向都有内置样例，且变体 id 均已登记', () => {
    const ids = new Set(MOTIONS.map((motion) => motion.id));
    const declared = new Set<string>();
    for (const motion of MOTIONS) {
      for (const [direction, variant] of Object.entries(motion.directions ?? {})) {
        declared.add(direction);
        expect(ids.has(variant), `${motion.id} -> ${variant}`).toBe(true);
      }
    }
    expect(declared.has('left')).toBe(true);
    expect(declared.has('front')).toBe(true);
    // right 由基础动作承担；三向都至少有一个样例
    expect(library.resolve('motion.point', 'right')?.durationMs).toBeGreaterThan(0);
  });
});

describe('执行器过渡协议', () => {
  it('进入时进度 = t', () => {
    expect(resolveTransitionExecutor('pose.arms-hang', 'pose.react-flinch', 0.25)).toEqual({
      id: 'pose.react-flinch',
      progress: 0.25,
    });
  });

  it('停留时进度恒为 1', () => {
    expect(resolveTransitionExecutor('pose.react-flinch', 'pose.react-flinch', 0)).toEqual({
      id: 'pose.react-flinch',
      progress: 1,
    });
  });

  it('退出时进度 = 1 - t', () => {
    expect(resolveTransitionExecutor('pose.react-flinch', 'pose.arms-hang', 0.25)).toEqual({
      id: 'pose.react-flinch',
      progress: 0.75,
    });
  });

  it('普通动作返回 null', () => {
    expect(resolveTransitionExecutor('pose.arms-hang', 'pose.wave-raised', 0.5)).toBeNull();
  });
});
