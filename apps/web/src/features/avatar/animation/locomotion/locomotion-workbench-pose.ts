/**
 * v7.8 Task 3：隔离工装姿态写入/基线恢复（从 locomotion-workbench 拆出以守 300 行门禁）。
 * 仅加 pose.yaw 模型朝向映射与兼容性 owned 骨集合；yaw=0 时与 Task 2 直线行为一致。
 */
import * as THREE from 'three';
import { applyTwoBoneIk } from '../adapters/vrm-ik';
import {
  GAIT_WORKBENCH_NODE_NAMES, type CapturedGaitRig, type GaitWorkbenchNodeKey,
} from './locomotion-workbench-capture';
import { solveGaitLeg } from './gait-leg-solver';
import type { GaitPose } from './gait-trajectory';
import type { LocomotionOwnership } from './compat/ownership';

export interface GaitPoseApplyStats {
  errors: number;
  degraded: number;
  lastDegradedReason: string | null;
  kneeBend: { left: number | null; right: number | null };
}

function ownedNodesOf(c: CapturedGaitRig, ownership: LocomotionOwnership): Set<THREE.Object3D> {
  const ownedNames = new Set(ownership.ownedBones);
  const nodes = new Set<THREE.Object3D>();
  for (const key of Object.keys(c.nodes) as GaitWorkbenchNodeKey[]) {
    const node = c.nodes[key];
    if (node && ownedNames.has(GAIT_WORKBENCH_NODE_NAMES[key])) nodes.add(node);
  }
  return nodes;
}

export function resetOwnedBaseline(c: CapturedGaitRig, ownership: LocomotionOwnership): number {
  const owned = ownedNodesOf(c, ownership);
  let maxDelta = 0;
  for (const [node, base] of c.baselineLocal) {
    if (!owned.has(node)) continue;
    node.position.copy(base.position);
    node.quaternion.copy(base.quaternion);
    maxDelta = Math.max(maxDelta, node.position.distanceTo(base.position),
      1 - Math.abs(node.quaternion.dot(base.quaternion)));
  }
  return maxDelta;
}

export type GaitPoseSnapshot = Map<THREE.Object3D, { position: THREE.Vector3; quaternion: THREE.Quaternion }>;

/** single-pass 渲染：缓存已求解的 owned 骨姿态，渲染前恢复以避免重复 IK。 */
export function snapshotOwnedPose(c: CapturedGaitRig, ownership: LocomotionOwnership): GaitPoseSnapshot {
  const owned = ownedNodesOf(c, ownership);
  const snapshot: GaitPoseSnapshot = new Map();
  for (const node of owned) {
    snapshot.set(node, { position: node.position.clone(), quaternion: node.quaternion.clone() });
  }
  return snapshot;
}

export function restoreOwnedPose(snapshot: GaitPoseSnapshot): void {
  for (const [node, pose] of snapshot) {
    node.position.copy(pose.position);
    node.quaternion.copy(pose.quaternion);
  }
}

function applyWorldDelta(node: THREE.Object3D, baseLocalQ: THREE.Quaternion, deltaWorld: THREE.Quaternion): void {
  const parentQ = node.parent ? node.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
  const localDelta = parentQ.clone().invert().multiply(deltaWorld).multiply(parentQ);
  node.quaternion.copy(localDelta.multiply(baseLocalQ));
}

export function applyGaitPose(
  c: CapturedGaitRig,
  scene: THREE.Object3D,
  pose: GaitPose,
  ownership: LocomotionOwnership,
): GaitPoseApplyStats {
  const stats: GaitPoseApplyStats = {
    errors: 0, degraded: 0, lastDegradedReason: null, kneeBend: { left: null, right: null },
  };
  const owned = ownedNodesOf(c, ownership);
  for (const [node, base] of c.baselineLocal) {
    if (!owned.has(node)) continue;
    node.position.copy(base.position);
    node.quaternion.copy(base.quaternion);
  }
  const up = new THREE.Vector3(0, 1, 0);
  const yawQ = new THREE.Quaternion().setFromAxisAngle(up, pose.yaw);
  const bodyLeft = pose.yaw === 0 ? c.leftAxis : c.leftAxis.clone().applyQuaternion(yawQ);
  const bodyForward = pose.yaw === 0 ? c.forwardAxis : c.forwardAxis.clone().applyQuaternion(yawQ);

  const delta = new THREE.Vector3(
    bodyLeft.x * pose.hip.x + bodyForward.x * pose.hip.z,
    pose.hip.y - c.standingHipHeight,
    bodyLeft.z * pose.hip.x + bodyForward.z * pose.hip.z,
  );
  const hips = c.nodes.hips!;
  if (hips.parent) {
    hips.parent.updateWorldMatrix(true, false);
    hips.position.copy(hips.parent.worldToLocal(c.hipsBaseWorld.clone().add(delta)));
  }
  scene.updateMatrixWorld(true);
  const baseOf = (node: THREE.Object3D) => c.baselineLocal.get(node)!.quaternion;
  // 兼容性让位时关闭骨盆/胸部反扭；根朝向 yaw 仍由髋根承担。
  const pelvisYaw = ownership.upperBodyYielded ? 0 : pose.pelvisYawRad;
  const totalYaw = pose.yaw + pelvisYaw;
  if (totalYaw !== 0) {
    applyWorldDelta(hips, baseOf(hips), new THREE.Quaternion().setFromAxisAngle(up, totalYaw));
    scene.updateMatrixWorld(true);
  }
  if (ownership.spine) {
    const spine = c.nodes.spine;
    if (spine && pose.chestYawRad !== pose.pelvisYawRad) {
      // 脊柱相对骨盆反向扭转，使胸/肩总世界 yaw 达到 pose.yaw + pose.chestYawRad。
      applyWorldDelta(spine, baseOf(spine),
        new THREE.Quaternion().setFromAxisAngle(up, pose.chestYawRad - pose.pelvisYawRad));
      scene.updateMatrixWorld(true);
    }
  }
  if (ownership.arms) {
    for (const side of ['left', 'right'] as const) {
      const arm = c.nodes[`${side}UpperArm`]!;
      const swingQ = new THREE.Quaternion().setFromAxisAngle(bodyLeft, -pose.armSwing[side]);
      applyWorldDelta(arm, baseOf(arm), swingQ);
      const forearm = c.nodes[`${side}LowerArm`];
      if (forearm) {
        const forward = Math.max(0, Math.min(1, pose.armSwing[side] / 0.48));
        if (forward > 1e-4) {
          applyWorldDelta(forearm, baseOf(forearm),
            new THREE.Quaternion().setFromAxisAngle(bodyLeft, -0.3 * forward));
        }
      }
    }
  }
  for (const side of ['left', 'right'] as const) {
    const target = pose.feet[side].target;
    const targetWorld = new THREE.Vector3(
      c.origin.x + bodyLeft.x * target.x + bodyForward.x * target.z,
      c.origin.y + target.y,
      c.origin.z + bodyLeft.z * target.x + bodyForward.z * target.z,
    );
    const upper = c.nodes[`${side}UpperLeg`]!;
    const lower = c.nodes[`${side}LowerLeg`]!;
    const foot = c.nodes[`${side}Foot`]!;
    const hipWorld = upper.getWorldPosition(new THREE.Vector3());
    const kneeWorld = lower.getWorldPosition(new THREE.Vector3());
    const poleWorld = kneeWorld.clone().addScaledVector(bodyForward, 0.25);
    const lengths = c.sideLengths[side];
    const solved = solveGaitLeg({
      hip: { x: hipWorld.x, y: hipWorld.y, z: hipWorld.z },
      target: { x: targetWorld.x, y: targetWorld.y, z: targetWorld.z },
      pole: { x: poleWorld.x, y: poleWorld.y, z: poleWorld.z },
      upperLength: lengths.upper, lowerLength: lengths.lower, minBendDeg: 5, maxFlexDeg: 150,
    });
    if (!solved.ok) { stats.errors += 1; continue; }
    if (solved.degraded) { stats.degraded += 1; stats.lastDegradedReason = solved.reason; }
    stats.kneeBend[side] = solved.kneeBendDeg;
    if (!applyTwoBoneIk(c.boneRefs, {
      upper: `${side}UpperLeg`, lower: `${side}LowerLeg`, end: `${side}Foot`,
      target: solved.target, pole: { x: poleWorld.x, y: poleWorld.y, z: poleWorld.z }, weight: 1, relax: 0,
    })) {
      stats.errors += 1;
    }
    const pitchQ = new THREE.Quaternion().setFromAxisAngle(bodyLeft, -pose.feet[side].pitchRad);
    const footWorldQ = pitchQ.multiply(yawQ).multiply(c.baselineFootWorldQuat[side]);
    const footParentQ = foot.parent ? foot.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    foot.quaternion.copy(footParentQ.invert().multiply(footWorldQ));
  }
  scene.updateMatrixWorld(true);
  return stats;
}
