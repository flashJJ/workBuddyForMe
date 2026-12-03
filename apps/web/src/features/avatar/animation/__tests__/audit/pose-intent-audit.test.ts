import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VrmAnimationRuntime } from '../../adapters/vrm';
import { loadModelRig, modelPath } from './vrm-rig';

/**
 * v6.6 姿势意图回归：直接预览姿势也必须走 `POSE_ARM_INTENTS`，
 * 不能退回欧拉把「抱臂/护头」放成双手叉腰；撑桌不能悬空。
 */

const KEEP = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'leftShoulder',
  'rightShoulder',
  'leftUpperArm',
  'rightUpperArm',
  'leftLowerArm',
  'rightLowerArm',
  'leftHand',
  'rightHand',
  'leftUpperLeg',
  'rightUpperLeg',
  'leftLowerLeg',
  'rightLowerLeg',
  'leftFoot',
  'rightFoot',
];

function makeRuntime(): {
  runtime: VrmAnimationRuntime;
  pose: (name: string) => THREE.Vector3;
} {
  const rig = loadModelRig(modelPath('xuetuan'), KEEP, { rotateVRM0: true });
  const runtime = new VrmAnimationRuntime(rig.bones, undefined, { x: -1, z: -1 });
  runtime.captureBase();
  const pose = (name: string): THREE.Vector3 => {
    const bone = rig.bones.get(name);
    if (!bone) throw new Error(`rig 缺少 ${name}`);
    return bone.node.getWorldPosition(new THREE.Vector3());
  };
  return { runtime, pose };
}

describe('姿势意图直出（v6.6）', () => {
  it('抱臂：肘外张、双手在胸前，而不是叉腰', () => {
    const { runtime, pose } = makeRuntime();
    runtime.applyPose('pose.stance-arms-crossed', 1, 0, false);
    const hips = pose('hips');
    const left = pose('leftHand');
    const right = pose('rightHand');
    const elbowL = pose('leftLowerArm');
    const elbowR = pose('rightLowerArm');
    expect(left.y).toBeGreaterThan(hips.y + 0.1);
    expect(right.y).toBeGreaterThan(hips.y + 0.1);
    // 肘部外张到体侧，双手在胸前中线附近交叠
    expect(elbowL.x).toBeGreaterThan(pose('leftUpperArm').x);
    expect(elbowR.x).toBeLessThan(pose('rightUpperArm').x);
    expect(Math.abs(left.x - right.x)).toBeLessThan(0.15);
  });

  it('护头：双手抬到头侧', () => {
    const { runtime, pose } = makeRuntime();
    runtime.applyPose('pose.react-guard-head', 1, 0, false);
    const head = pose('head');
    const left = pose('leftHand');
    const right = pose('rightHand');
    expect(left.y).toBeGreaterThan(head.y - 0.08);
    expect(right.y).toBeGreaterThan(head.y - 0.08);
    expect(Math.abs(left.x - right.x)).toBeGreaterThan(0.15);
  });

  it('撑桌：双脚仍在髋部以下，双手收窄不铺开', () => {
    const { runtime, pose } = makeRuntime();
    runtime.applyPose('pose.stance-neutral', 1, 0, false);
    const baseline = Math.min(pose('leftFoot').y, pose('rightFoot').y);
    runtime.applyPose('pose.lean-desk', 1, 0, false);
    const hips = pose('hips');
    const feet = Math.max(pose('leftFoot').y, pose('rightFoot').y);
    expect(feet).toBeLessThan(hips.y);
    expect(Math.abs(feet - baseline)).toBeLessThan(0.12);
    // v6.6：双手收窄到键盘宽度，避免从正面看像僵尸铺开手臂
    const hands = Math.abs(pose('leftHand').x - pose('rightHand').x);
    expect(hands).toBeLessThan(0.35);
  });

  it('桌边打字：双手在身前、介于髋与头之间，宽度收在键盘范围', () => {
    const { runtime, pose } = makeRuntime();
    runtime.applyPose('pose.desk-type', 1, 0, false);
    const hips = pose('hips');
    const head = pose('head');
    const left = pose('leftHand');
    const right = pose('rightHand');
    expect(left.z).toBeGreaterThan(hips.z + 0.15);
    expect(right.z).toBeGreaterThan(hips.z + 0.15);
    expect(left.y).toBeGreaterThan(hips.y + 0.05);
    expect(left.y).toBeLessThan(head.y - 0.15);
    expect(Math.abs(left.x - right.x)).toBeLessThan(0.35);
  });
});
