import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { vi } from 'vitest';
import type { VrmAnimationRuntime } from '../../../../animation/adapters/vrm';
import type { NormalizedBoneRef } from '../../../../pose/bones';
import { VrmSeating } from '../vrm-seating';
import type { WindowEdgeSeatPose } from '../../../../animation/seating';

export function makeRig(baseRotationY = 0, withLegs = true) {
  const scene = new THREE.Group();
  scene.rotation.y = baseRotationY;
  scene.position.y = 0.5;
  const nodes = new Map<string, THREE.Object3D>();
  const bones = new Map<string, NormalizedBoneRef>();
  const add = (name: string, parent: string | null, pos: [number, number, number]) => {
    const node = new THREE.Object3D();
    node.position.set(...pos);
    (parent ? nodes.get(parent)! : scene).add(node);
    nodes.set(name, node);
    bones.set(name, { name, node, baseQuat: node.quaternion.clone() });
  };
  add('hips', null, [0, 0.9, 0]);
  add('spine', 'hips', [0, 0.2, 0]);
  add('neck', 'spine', [0, 0.15, 0]);
  add('head', 'neck', [0, 0.1, 0]);
  add('leftUpperArm', 'spine', [-0.18, 0.15, 0]);
  add('leftLowerArm', 'leftUpperArm', [-0.26, 0, 0]);
  add('leftHand', 'leftLowerArm', [-0.2, 0, 0]);
  add('rightUpperArm', 'spine', [0.18, 0.15, 0]);
  add('rightLowerArm', 'rightUpperArm', [0.26, 0, 0]);
  add('rightHand', 'rightLowerArm', [0.2, 0, 0]);
  if (withLegs) {
    add('leftUpperLeg', 'hips', [-0.1, -0.05, 0]);
    add('leftLowerLeg', 'leftUpperLeg', [0, -0.4, 0.02]);
    add('leftFoot', 'leftLowerLeg', [0, -0.42, 0.02]);
    add('rightUpperLeg', 'hips', [0.1, -0.05, 0]);
    add('rightLowerLeg', 'rightUpperLeg', [0, -0.4, 0.02]);
    add('rightFoot', 'rightLowerLeg', [0, -0.42, 0.02]);
  }
  const humanoid = {
    getRawBoneNode: (name: string) => nodes.get(name) ?? null,
    getNormalizedBoneNode: (name: string) => nodes.get(name) ?? null,
  };
  const vrm = { scene, lookAt: null, humanoid } as unknown as VRM;
  return { scene, nodes, bones, vrm };
}

export function makeSeating(baseRotationY = 0, withLegs = true) {
  const rig = makeRig(baseRotationY, withLegs);
  const anim = { applyPose: vi.fn(() => 1) } as unknown as VrmAnimationRuntime;
  return { ...rig, anim, seating: new VrmSeating(rig.vrm, rig.bones, anim) };
}

export const SIT_POSE: WindowEdgeSeatPose = {
  kind: 'sit', edge: 'top', anchor: { mode: 'sill' },
  contact: { offsetX: 40, offsetY: -480, toleranceDip: 8 },
  anchorGeneration: 1, petWindowGeneration: 1, movementId: 'sit-1-1',
};
export const LEAN_POSE: WindowEdgeSeatPose = {
  kind: 'lean', edge: 'left', lean: { direction: 'right' },
  contact: { offsetX: -270, offsetY: 0, toleranceDip: 8 },
  anchorGeneration: 1, petWindowGeneration: 1, movementId: 'sit-1-2',
};
