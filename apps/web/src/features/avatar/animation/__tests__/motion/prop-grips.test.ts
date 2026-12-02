import { describe, expect, it } from 'vitest';
import { POSES } from '@wbfm/motion/poses';
import { POSE_EXECUTORS } from '../../adapters/vrm-executors';
import { HOLD_GRIP_BY_POSE, PROP_GRIPS, gripPoseForHand } from '../../arms/prop-grips';

describe('持物 grip 组件（v6.6）', () => {
  it('每个 grip 都有执行器与左右手型姿势', () => {
    const ids = new Set(POSES.map((pose) => pose.id));
    for (const grip of Object.values(PROP_GRIPS)) {
      expect(POSE_EXECUTORS[grip.poseId], grip.poseId).toBeTypeOf('function');
      expect(ids.has(gripPoseForHand('right', grip.handShape)), grip.poseId).toBe(true);
      expect(ids.has(gripPoseForHand('left', grip.handShape)), grip.poseId).toBe(true);
      expect(HOLD_GRIP_BY_POSE[grip.poseId]).toBe(grip);
    }
  });

  it('掌心语义：杯朝上，花/手机/麦克风朝内', () => {
    expect(PROP_GRIPS.cup.right.palm?.[1] ?? 0).toBeGreaterThan(0.9);
    for (const grip of [PROP_GRIPS.stem, PROP_GRIPS.phone, PROP_GRIPS.mic]) {
      // 右手掌心朝内 = 角色左侧 = +X；左手镜像
      expect(grip.right.palm?.[0] ?? 0).toBeGreaterThan(0.9);
      expect(grip.left.palm?.[0] ?? 0).toBeLessThan(-0.9);
    }
  });
});
