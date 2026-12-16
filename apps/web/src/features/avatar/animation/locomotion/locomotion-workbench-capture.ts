/**
 * v7.8 Task 2：工装骨架捕获（只读）。从 VRM normalized rig 建立世界轴向、
 * 站立基线、左右腿段长与 touched 骨基线快照；不修改任何骨骼/场景。
 */
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { NormalizedBoneRef } from '../../pose/bones';
import type { GaitRigGeometry } from './gait-trajectory';

export const GAIT_WORKBENCH_NODE_NAMES = {
  spine: 'spine', hips: 'hips', leftUpperLeg: 'leftUpperLeg', rightUpperLeg: 'rightUpperLeg',
  leftLowerLeg: 'leftLowerLeg', rightLowerLeg: 'rightLowerLeg',
  leftFoot: 'leftFoot', rightFoot: 'rightFoot',
  leftToes: 'leftToes', rightToes: 'rightToes',
  leftUpperArm: 'leftUpperArm', rightUpperArm: 'rightUpperArm',
  leftLowerArm: 'leftLowerArm', rightLowerArm: 'rightLowerArm',
} as const;
export type GaitWorkbenchNodeKey = keyof typeof GAIT_WORKBENCH_NODE_NAMES;
export type GaitWorkbenchSide = 'left' | 'right';

export interface CapturedGaitRig {
  rig: GaitRigGeometry;
  sideLengths: Record<GaitWorkbenchSide, { upper: number; lower: number }>;
  origin: THREE.Vector3;
  leftAxis: THREE.Vector3;
  forwardAxis: THREE.Vector3;
  hipsBaseWorld: THREE.Vector3;
  /** 站立时 upperLeg 骨到脚踝的竖直高度；姿态位移以此为基线。 */
  standingHipHeight: number;
  nodes: Partial<Record<GaitWorkbenchNodeKey, THREE.Object3D>>;
  touched: THREE.Object3D[];
  baselineLocal: Map<THREE.Object3D, { position: THREE.Vector3; quaternion: THREE.Quaternion }>;
  baselineFootWorldQuat: Record<GaitWorkbenchSide, THREE.Quaternion>;
  baselineArmWorldQuat: Record<GaitWorkbenchSide, THREE.Quaternion>;
  boneRefs: Map<string, NormalizedBoneRef>;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
export const vecOf = (v: THREE.Vector3) => ({ x: v.x, y: v.y, z: v.z });
const nodeAt = (vrm: VRM, name: string): THREE.Object3D | null =>
  vrm.humanoid?.getNormalizedBoneNode?.(name as never) ?? null;

export function captureGaitRig(vrm: VRM): CapturedGaitRig | null {
  const scene = vrm.scene;
  if (!scene || !vrm.humanoid) return null;
  scene.updateMatrixWorld(true);
  const nodes: Partial<Record<GaitWorkbenchNodeKey, THREE.Object3D>> = {};
  for (const key of Object.keys(GAIT_WORKBENCH_NODE_NAMES) as GaitWorkbenchNodeKey[]) {
    const node = nodeAt(vrm, GAIT_WORKBENCH_NODE_NAMES[key]);
    if (node) nodes[key] = node;
  }
  const required: GaitWorkbenchNodeKey[] = ['hips', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg',
    'rightLowerLeg', 'leftFoot', 'rightFoot', 'leftUpperArm', 'rightUpperArm'];
  if (required.some((key) => !nodes[key])) return null;
  const world = (key: GaitWorkbenchNodeKey) => nodes[key]!.getWorldPosition(new THREE.Vector3());
  const hips = world('hips'), leftFoot = world('leftFoot'), rightFoot = world('rightFoot');
  const leftKnee = world('leftLowerLeg'), rightKnee = world('rightLowerLeg');
  const leftUpper = world('leftUpperLeg'), rightUpper = world('rightUpperLeg');
  const ankleY = (leftFoot.y + rightFoot.y) / 2;
  // 腿 IK 根是 upperLeg 骨（不是 hips 骨）；站立可能接近伸直，步态基准略降 1.5% 留有限膝弯。
  const standingHipHeight = (leftUpper.y + rightUpper.y) / 2 - ankleY;
  if (!(standingHipHeight > 0)) return null;
  const leftLen = { upper: leftUpper.distanceTo(leftKnee), lower: leftKnee.distanceTo(leftFoot) };
  const rightLen = { upper: rightUpper.distanceTo(rightKnee), lower: rightKnee.distanceTo(rightFoot) };
  if (![leftLen.upper, leftLen.lower, rightLen.upper, rightLen.lower].every((v) => finite(v) && v > 0)) return null;
  const legAverage = (leftLen.upper + leftLen.lower + rightLen.upper + rightLen.lower) / 2;
  const hipHeight = Math.min(standingHipHeight, legAverage * 0.985);
  const leftAxis = new THREE.Vector3().subVectors(leftFoot, rightFoot);
  leftAxis.y = 0;
  if (leftAxis.lengthSq() < 1e-10) leftAxis.set(1, 0, 0);
  leftAxis.normalize();
  const forwardAxis = new THREE.Vector3();
  const toes = [nodes.leftToes, nodes.rightToes].filter((n): n is THREE.Object3D => Boolean(n));
  if (toes.length > 0) {
    const toeMid = toes.reduce((sum, n) => sum.add(n.getWorldPosition(new THREE.Vector3())), new THREE.Vector3())
      .multiplyScalar(1 / toes.length);
    forwardAxis.copy(toeMid).sub(new THREE.Vector3().addVectors(leftFoot, rightFoot).multiplyScalar(0.5));
  } else {
    forwardAxis.copy(new THREE.Vector3().addVectors(leftKnee, rightKnee).multiplyScalar(0.5))
      .sub(new THREE.Vector3().addVectors(leftFoot, rightFoot).multiplyScalar(0.5));
  }
  forwardAxis.y = 0;
  forwardAxis.addScaledVector(leftAxis, -forwardAxis.dot(leftAxis));
  if (forwardAxis.lengthSq() < 1e-10) {
    forwardAxis.set(0, 0, 1).transformDirection(scene.matrixWorld);
    forwardAxis.y = 0;
    forwardAxis.addScaledVector(leftAxis, -forwardAxis.dot(leftAxis));
  }
  if (forwardAxis.lengthSq() < 1e-10) forwardAxis.set(0, 0, 1);
  forwardAxis.normalize();
  const origin = new THREE.Vector3(hips.x, ankleY, hips.z);
  const canon = (p: THREE.Vector3) => {
    const rel = p.clone().sub(origin);
    return { x: rel.dot(leftAxis), z: rel.dot(forwardAxis) };
  };
  const baseLeft = canon(leftFoot), baseRight = canon(rightFoot);
  const footHalfWidth = Math.max(1e-3, (baseLeft.x - baseRight.x) / 2);
  const footForwardOffset = (baseLeft.z + baseRight.z) / 2;
  const touchedKeys: GaitWorkbenchNodeKey[] = ['hips', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg',
    'rightLowerLeg', 'leftFoot', 'rightFoot', 'leftUpperArm', 'rightUpperArm'];
  if (nodes.spine) touchedKeys.push('spine');
  if (nodes.leftLowerArm) touchedKeys.push('leftLowerArm');
  if (nodes.rightLowerArm) touchedKeys.push('rightLowerArm');
  const touched = touchedKeys.map((key) => nodes[key]!);
  const baselineLocal = new Map<THREE.Object3D, { position: THREE.Vector3; quaternion: THREE.Quaternion }>();
  for (const node of touched) {
    baselineLocal.set(node, { position: node.position.clone(), quaternion: node.quaternion.clone() });
  }
  const baselineFootWorldQuat: Record<GaitWorkbenchSide, THREE.Quaternion> = {
    left: nodes.leftFoot!.getWorldQuaternion(new THREE.Quaternion()),
    right: nodes.rightFoot!.getWorldQuaternion(new THREE.Quaternion()),
  };
  const baselineArmWorldQuat: Record<GaitWorkbenchSide, THREE.Quaternion> = {
    left: nodes.leftUpperArm!.getWorldQuaternion(new THREE.Quaternion()),
    right: nodes.rightUpperArm!.getWorldQuaternion(new THREE.Quaternion()),
  };
  const boneRefs = new Map<string, NormalizedBoneRef>();
  for (const key of ['leftUpperLeg', 'leftLowerLeg', 'leftFoot',
    'rightUpperLeg', 'rightLowerLeg', 'rightFoot'] as GaitWorkbenchNodeKey[]) {
    const node = nodes[key]!;
    boneRefs.set(GAIT_WORKBENCH_NODE_NAMES[key], {
      name: GAIT_WORKBENCH_NODE_NAMES[key], node, baseQuat: node.quaternion.clone(),
    });
  }
  return {
    rig: {
      hipHeight, upperLegLength: (leftLen.upper + rightLen.upper) / 2,
      lowerLegLength: (leftLen.lower + rightLen.lower) / 2,
      footHalfWidth, footForwardOffset, ankleHeight: 0,
    },
    sideLengths: { left: leftLen, right: rightLen }, origin, leftAxis, forwardAxis,
    hipsBaseWorld: hips.clone(), standingHipHeight, nodes, touched, baselineLocal,
    baselineFootWorldQuat, baselineArmWorldQuat, boneRefs,
  };
}
