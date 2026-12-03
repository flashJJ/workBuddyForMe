import { describe, expect, it } from 'vitest';
import { HAND_POSES } from '../hands';
import { PROP_GRIPS, gripPoseForHand } from './grips';
import { POSES } from '../index';
import { POSE_ARM_INTENTS } from './pose-intents';
import { lerpArmPair, CROSSED_ARMS, HANG } from './intents';
import { PREVIEW_POSES } from './preview';

/**
 * v6.6 M5：语义单一真源校验。
 *
 * 姿势数据、手臂意图、持物 grip 全部在 motion 内；
 * 这里锁住「有意图就不再有手臂欧拉」「意图表与姿势一致」「grip 引用有效」。
 */

const ARM_BONES = [
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
] as const;

const poseById = new Map(POSES.map((pose) => [pose.id, pose]));

describe('姿势语义单一真源（v6.6 M5）', () => {
  it('带 arms 的姿势不再写手臂欧拉', () => {
    for (const pose of POSES) {
      if (!pose.arms) continue;
      for (const bone of ARM_BONES) {
        expect(pose.bones[bone], `${pose.id}.${bone}`).toBeUndefined();
      }
      for (const variant of pose.variants ?? []) {
        for (const bone of ARM_BONES) {
          expect(variant.bones[bone], `${pose.id}.variant.${bone}`).toBeUndefined();
        }
      }
    }
  });

  it('POSE_ARM_INTENTS 与 POSES.arms 完全一致', () => {
    for (const [id, arms] of Object.entries(POSE_ARM_INTENTS)) {
      expect(poseById.has(id), id).toBe(true);
      expect(poseById.get(id)?.arms).toEqual(arms);
    }
    for (const pose of POSES) {
      if (pose.arms) expect(POSE_ARM_INTENTS[pose.id]).toEqual(pose.arms);
    }
  });

  it('grip 引用的持物执行器与左右手型都存在', () => {
    const handIds = new Set(HAND_POSES.map((pose) => pose.id));
    for (const grip of Object.values(PROP_GRIPS)) {
      // grip poseId 是运行时执行器 id（pose.hold-* / pose.prop-hold），不是 L1 姿势数据
      expect(grip.poseId.startsWith('pose.hold-') || grip.poseId === 'pose.prop-hold', grip.poseId).toBe(true);
      expect(handIds.has(gripPoseForHand('right', grip.handShape)), grip.poseId).toBe(true);
      expect(handIds.has(gripPoseForHand('left', grip.handShape)), grip.poseId).toBe(true);
    }
  });

  it('lerpArmPair 在端点保持原值，中途逐分量线性插值', () => {
    const a = HANG;
    const b = CROSSED_ARMS;
    const start = lerpArmPair(a, b, 0);
    const end = lerpArmPair(a, b, 1);
    expect(start.left.upper[0]).toBeCloseTo(a.left.upper[0], 6);
    expect(start.right.lower[2]).toBeCloseTo(a.right.lower[2], 6);
    expect(end.left.upper[0]).toBeCloseTo(b.left.upper[0], 6);
    expect(end.right.lower[2]).toBeCloseTo(b.right.lower[2], 6);
    expect(end.right.palm?.[1]).toBeCloseTo(b.right.palm?.[1] ?? 0, 6);
    const mid = lerpArmPair(a, b, 0.5);
    expect(mid.left.upper[0]).toBeCloseTo((a.left.upper[0] + b.left.upper[0]) / 2, 6);
    expect(mid.right.lower[2]).toBeCloseTo((a.right.lower[2] + b.right.lower[2]) / 2, 6);
  });

  it('预览白名单只含存在的姿势，且不暴露内部帧', () => {
    expect(PREVIEW_POSES.length).toBeLessThanOrEqual(40);
    expect(new Set(PREVIEW_POSES).size).toBe(PREVIEW_POSES.length);
    for (const id of PREVIEW_POSES) expect(poseById.has(id), id).toBe(true);
    expect(PREVIEW_POSES).not.toContain('pose.desk-type-tap');
    expect(PREVIEW_POSES).not.toContain('pose.desk-sip-drink');
    expect(PREVIEW_POSES).not.toContain('pose.desk-shift-left');
    expect(PREVIEW_POSES).not.toContain('pose.sit-desk');
  });
});
