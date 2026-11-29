import { describe, expect, it } from 'vitest';
import { MOTIONS } from '..';
import { POSES } from '../../poses';
import { PERFORM_MOTIONS } from '.';

const poseIds = new Set(POSES.map((pose) => pose.id));
const motionIds = new Set(MOTIONS.map((motion) => motion.id));

describe('v6.0 M1 表演动作内容扩容', () => {
  it('至少新增 15 条动作，且全部进入总注册表', () => {
    expect(PERFORM_MOTIONS.length).toBeGreaterThanOrEqual(15);
    for (const motion of PERFORM_MOTIONS) {
      expect(motionIds.has(motion.id), motion.id).toBe(true);
      expect(new Set(MOTIONS.map((item) => item.id)).size).toBe(MOTIONS.length);
    }
  });

  it('每条动作的关键帧姿势都已登记、时间严格递增', () => {
    for (const motion of PERFORM_MOTIONS) {
      let last = -1;
      for (const key of motion.keys) {
        expect(poseIds.has(key.pose), `${motion.id}: 缺少姿势 ${key.pose}`).toBe(true);
        expect(key.at, `${motion.id}: 关键帧时间未递增`).toBeGreaterThan(last);
        expect(key.at, `${motion.id}: 关键帧超出时长`).toBeLessThanOrEqual(motion.durationMs);
        last = key.at;
      }
    }
  });

  it('指向动作提供 left / front 变体；right 由基础动作承担', () => {
    const point = PERFORM_MOTIONS.find((motion) => motion.id === 'motion.point');
    expect(point?.directions?.left).toBe('motion.point-left');
    expect(point?.directions?.front).toBe('motion.point-front');
    expect(motionIds.has('motion.point-left')).toBe(true);
    expect(motionIds.has('motion.point-front')).toBe(true);
    expect(poseIds.has('pose.point-right')).toBe(true);
  });
});
