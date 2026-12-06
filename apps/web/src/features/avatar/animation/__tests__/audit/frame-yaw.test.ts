import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MOTIONS } from '@wbfm/motion';
import { POSE_ARM_INTENTS } from '@wbfm/motion/poses';
import { VrmAnimationRuntime } from '../../adapters/vrm';
import { POSE_EXECUTORS } from '../../adapters/vrm-executors';
import type { NormalizedBoneRef } from '../../../pose/bones';

/**
 * v6.18 B-122 同类排查：所有「世界方向求解」的姿势/动作必须在任意身体朝向下
 * 保持手部相对身体不变。
 *
 * 判定方式：场景整体转 yaw、并把同一个 yaw 作为 frameYaw 传给求解器，此时
 * 手腕在场景局部坐标里的位置/朝向应与 yaw=0 完全一致。若某个姿势/动作漏传
 * 或写死了 frameYaw，局部手位就会随身体朝向漂移（伏案期手甩到身后即此类）。
 */
const YAWS = [Math.PI / 2, Math.PI, -Math.PI / 2];
const POSITION_EPS = 2e-3;
const QUAT_DOT_EPS = 1e-3;

function ref(name: string, node: THREE.Object3D): NormalizedBoneRef {
  return { name, node, baseQuat: node.quaternion.clone() };
}

function buildRig(): { scene: THREE.Object3D; bones: Map<string, NormalizedBoneRef> } {
  const scene = new THREE.Object3D();
  const nodes = new Map<string, THREE.Object3D>();
  const attach = (name: string, parent: THREE.Object3D | null, pos: [number, number, number]) => {
    const node = new THREE.Object3D();
    node.position.set(pos[0], pos[1], pos[2]);
    (parent ?? scene).add(node);
    nodes.set(name, node);
    return node;
  };
  const hips = attach('hips', null, [0, 0.95, 0]);
  const spine = attach('spine', hips, [0, 0.12, 0]);
  const chest = attach('chest', spine, [0, 0.16, 0]);
  const neck = attach('neck', chest, [0, 0.16, 0]);
  attach('head', neck, [0, 0.1, 0]);
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1;
    const upper = attach(`${side}UpperArm`, chest, [sign * 0.16, 0.1, 0]);
    const lower = attach(`${side}LowerArm`, upper, [0, -0.28, 0]);
    const hand = attach(`${side}Hand`, lower, [0, -0.26, 0]);
    attach(`${side}MiddleProximal`, hand, [0, -0.07, 0.02]);
    attach(`${side}IndexProximal`, hand, [sign * 0.02, -0.07, 0.02]);
    const leg = attach(`${side}UpperLeg`, hips, [sign * 0.09, -0.05, 0]);
    const shin = attach(`${side}LowerLeg`, leg, [0, -0.4, 0]);
    attach(`${side}Foot`, shin, [0, -0.4, 0]);
  }
  const bones = new Map<string, NormalizedBoneRef>();
  for (const [name, node] of nodes) bones.set(name, ref(name, node));
  return { scene, bones };
}

interface HandSnapshot {
  left: { pos: [number, number, number]; quat: [number, number, number, number] };
  right: { pos: [number, number, number]; quat: [number, number, number, number] };
}

function snapshot(scene: THREE.Object3D, bones: Map<string, NormalizedBoneRef>): HandSnapshot {
  const inv = scene.getWorldQuaternion(new THREE.Quaternion()).invert();
  const out: HandSnapshot = {
    left: { pos: [0, 0, 0], quat: [0, 0, 0, 0] },
    right: { pos: [0, 0, 0], quat: [0, 0, 0, 0] },
  };
  for (const side of ['left', 'right'] as const) {
    const hand = bones.get(`${side}Hand`)?.node;
    if (!hand) throw new Error(`合成 rig 缺少 ${side}Hand`);
    const pos = scene.worldToLocal(hand.getWorldPosition(new THREE.Vector3()));
    const quat = inv.clone().multiply(hand.getWorldQuaternion(new THREE.Quaternion()));
    out[side] = {
      pos: [pos.x, pos.y, pos.z],
      quat: [quat.x, quat.y, quat.z, quat.w],
    };
  }
  return out;
}

function withRuntime(yaw: number, build: (runtime: VrmAnimationRuntime, scene: THREE.Object3D) => void): HandSnapshot {
  const { scene, bones } = buildRig();
  scene.rotation.y = yaw;
  scene.updateMatrixWorld(true);
  const runtime = new VrmAnimationRuntime(bones, undefined, { x: -1, z: -1 });
  runtime.captureBase();
  build(runtime, scene);
  scene.updateMatrixWorld(true);
  return snapshot(scene, bones);
}

function expectSame(base: HandSnapshot, actual: HandSnapshot, label: string): void {
  for (const side of ['left', 'right'] as const) {
    const a = base[side];
    const b = actual[side];
    const dy = a.pos[1] - b.pos[1];
    const dz = a.pos[2] - b.pos[2];
    const dist = Math.hypot(a.pos[0] - b.pos[0], dy, dz);
    expect(dist, `${label} ${side} 手位漂移`).toBeLessThan(POSITION_EPS);
    const dot =
      a.quat[0] * b.quat[0] +
      a.quat[1] * b.quat[1] +
      a.quat[2] * b.quat[2] +
      a.quat[3] * b.quat[3];
    expect(Math.abs(dot), `${label} ${side} 手腕朝向漂移`).toBeGreaterThan(1 - QUAT_DOT_EPS);
  }
}

const poseIds = [...new Set([...Object.keys(POSE_ARM_INTENTS), ...Object.keys(POSE_EXECUTORS)])];

describe('世界方向姿势/动作与身体转向一致（B-122 同类排查）', () => {
  it.each(poseIds)('姿势 %s：任意身体朝向下手部相对身体不变', (id) => {
    const base = withRuntime(0, (runtime) => runtime.applyPose(id, 1, 0, false, 0));
    for (const yaw of YAWS) {
      const actual = withRuntime(yaw, (runtime) => runtime.applyPose(id, 1, 0, false, yaw));
      expectSame(base, actual, `${id}@${yaw.toFixed(3)}`);
    }
  });

  const motionCases = MOTIONS.flatMap((motion) => [0, 600, 1500].map((timeMs) => [motion.id, timeMs] as const));
  it.each(motionCases)('动作 %s @%ims：任意身体朝向下手部相对身体不变', (id, timeMs) => {
    const base = withRuntime(0, (runtime) => {
      runtime.setFrameYaw(0);
      runtime.applyMotion(id, timeMs);
    });
    for (const yaw of YAWS) {
      const actual = withRuntime(yaw, (runtime) => {
        runtime.setFrameYaw(yaw);
        runtime.applyMotion(id, timeMs);
      });
      expectSame(base, actual, `${id}@${timeMs}@${yaw.toFixed(3)}`);
    }
  });
});
