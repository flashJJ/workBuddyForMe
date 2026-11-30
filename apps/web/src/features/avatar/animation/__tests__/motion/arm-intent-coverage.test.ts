import { describe, expect, it } from 'vitest';
import { DEFAULT_MOTION_CONTENT } from '../../content';
import { POSE_ARM_INTENTS } from '../../arms/pose-intents';
import { POSE_EXECUTORS } from '../../adapters/vrm-executors';

/**
 * v6.1 T2.4：内容完备性门禁。
 *
 * `applyMotion` 可播放任意注册动作（剧本/待机/点击都会走到这里），
 * 每个关键帧姿势必须有世界方向意图、执行器，或本来就不写手臂；
 * 否则会静默回到欧拉路径，正是本次跨模型手臂变形的根因。
 */

/** 只算「改变手臂朝向」的骨骼；手型姿势（腕/手指）不参与方向判定 */
const ARM_BONES = new Set([
  'leftUpperArm', 'leftLowerArm',
  'rightUpperArm', 'rightLowerArm',
]);

/** 显式白名单：已登记待办，不参与舞台，先保留欧拉路径 */
const EULER_WHITELIST = new Set([
  /** M2 待补：侧伸展双臂上下拉伸，舞台脚本未放行 */
  'pose.side-stretch',
]);

describe('动作内容的手臂意图覆盖', () => {
  it('每个动作关键帧姿势都有意图、执行器或手臂中立', () => {
    const poses = new Map(DEFAULT_MOTION_CONTENT.poses.map((pose) => [pose.id, pose]));
    const gaps = new Set<string>();
    for (const motion of DEFAULT_MOTION_CONTENT.motions) {
      for (const key of motion.keys) {
        if (POSE_ARM_INTENTS[key.pose] || POSE_EXECUTORS[key.pose]) continue;
        if (EULER_WHITELIST.has(key.pose)) continue;
        const pose = poses.get(key.pose);
        if (!pose) {
          gaps.add(`${motion.id} → ${key.pose}（姿势不存在）`);
          continue;
        }
        if (Object.keys(pose.bones).some((name) => ARM_BONES.has(name))) {
          gaps.add(`${motion.id} → ${key.pose}`);
        }
      }
    }
    expect([...gaps].sort()).toEqual([]);
  });
});
