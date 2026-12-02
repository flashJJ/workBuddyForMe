import { describe, expect, it } from 'vitest';
import { BEHAVIORS, DEFAULT_MOTION_CONTENT, MOTIONS, POSES } from './index';

describe('@wbfm/motion 默认内容（v4.0 M2）', () => {
  it('默认快照直接引用内置注册表，不拷贝', () => {
    expect(DEFAULT_MOTION_CONTENT.poses).toBe(POSES);
    expect(DEFAULT_MOTION_CONTENT.motions).toBe(MOTIONS);
    expect(DEFAULT_MOTION_CONTENT.behaviors).toBe(BEHAVIORS);
    expect(DEFAULT_MOTION_CONTENT.version).toBe('builtin');
  });

  it('三张注册表非空且 id 唯一', () => {
    for (const list of [POSES, MOTIONS, BEHAVIORS]) {
      expect(list.length).toBeGreaterThan(0);
      expect(new Set(list.map((item) => item.id)).size).toBe(list.length);
    }
  });

  it('动作关键帧引用的姿势都存在（执行器姿势除外）', () => {
    const poseIds = new Set(POSES.map((pose) => pose.id));
    // 运行时执行器姿势不在 L1 注册表里，允许被动作引用
    const executorPoses = new Set([
      'pose.hold-cup',
      'pose.hold-stem',
      'pose.hold-phone',
      'pose.hold-mic',
    ]);
    for (const motion of MOTIONS) {
      for (const key of motion.keys) {
        if (executorPoses.has(key.pose)) continue;
        expect(poseIds.has(key.pose), `${motion.id} -> ${key.pose}`).toBe(true);
      }
    }
  });
});
