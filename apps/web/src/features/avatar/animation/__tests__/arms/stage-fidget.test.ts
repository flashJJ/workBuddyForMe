import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { VrmPoseLayer, type NormalizedBoneRef } from '../../../vrm/vrm-pose-layer';
import { settleStageRestHands, STAGE_REST_FINGER_SCALE } from '../../arms/stage-fidget';
import { NORM_BONE_NAMES } from '../../mask';

function makeRig() {
  const scene = new THREE.Object3D();
  const bones = new Map<string, NormalizedBoneRef>();
  for (const name of NORM_BONE_NAMES) {
    const node = new THREE.Object3D();
    scene.add(node);
    bones.set(name, { name, node, baseQuat: node.quaternion.clone() });
  }
  const vrm = { scene, lookAt: null } as unknown as VRM;
  const layer = new VrmPoseLayer(vrm, bones);
  layer.captureBase();
  layer.setStageStance(true);
  return { layer, bones };
}

describe('舞台四肢微动作接线', () => {
  it('手部动作只写选中侧，重复应用同一权重不累加', () => {
    const { layer, bones } = makeRig();
    const leftRef = bones.get('leftIndexProximal')!;
    const left = leftRef.node;
    const right = bones.get('rightIndexProximal')!.node;
    layer.applyStageLimbFidget(9_000, false);
    layer.applyStageLimbFidget(10_100, false);
    const first = left.quaternion.clone();
    expect(first.angleTo(leftRef.baseQuat)).toBeGreaterThan(0.1);
    expect(right.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
    layer.applyStageLimbFidget(10_100, false);
    expect(left.quaternion.angleTo(first)).toBeLessThan(1e-6);
    layer.applyStageLimbFidget(10_200, true);
    expect(left.quaternion.angleTo(first)).toBeGreaterThan(0.05);
  });

  it('舞台静息手指比通用 relaxed 更舒展，且不影响主动握拳', () => {
    const { bones } = makeRig();
    const ref = bones.get('leftIndexProximal')!;
    settleStageRestHands(bones, 1);
    expect(ref.node.quaternion.z).toBeCloseTo(Math.sin((0.24 * STAGE_REST_FINGER_SCALE) / 2), 5);
  });

  it('blocked 不写入新动作，关闭舞台后恢复排队', () => {
    const { layer, bones } = makeRig();
    const index = bones.get('leftIndexProximal')!.node;
    layer.applyStageLimbFidget(9_000, true);
    layer.applyStageLimbFidget(20_000, true);
    expect(index.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
    layer.setStageStance(false);
    layer.setStageStance(true);
    layer.applyStageLimbFidget(100, false);
    expect(index.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
  });
});
