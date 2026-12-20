import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { describe, expect, it, vi } from 'vitest';
import type { VrmAnimationRuntime } from '../../../../animation/adapters/vrm';
import type { NormalizedBoneRef } from '../../../../pose/bones';
import { VrmSeating } from '../vrm-seating';
import { VrmPoseLayer } from '../../../vrm-pose-layer';
import { VrmFrameLedger } from '../../vrm-frame-ledger';
import {
  mapWindowAnchorToEdgePose, type WindowEdgeSeatPose,
} from '../../../../animation/seating';

function makeRig(baseRotationY = 0, withLegs = true) {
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

function makeSeating(baseRotationY = 0, withLegs = true) {
  const rig = makeRig(baseRotationY, withLegs);
  const anim = { applyPose: vi.fn(() => 1) } as unknown as VrmAnimationRuntime;
  return { ...rig, anim, seating: new VrmSeating(rig.vrm, rig.bones, anim) };
}

const SIT_POSE: WindowEdgeSeatPose = {
  kind: 'sit', edge: 'top', anchor: { mode: 'sill' },
  contact: { offsetX: 40, offsetY: -480, toleranceDip: 8 },
  anchorGeneration: 1, petWindowGeneration: 1, movementId: 'sit-1-1',
};
const LEAN_POSE: WindowEdgeSeatPose = {
  kind: 'lean', edge: 'left', lean: { direction: 'right' },
  contact: { offsetX: -270, offsetY: 0, toleranceDip: 8 },
  anchorGeneration: 1, petWindowGeneration: 1, movementId: 'sit-1-2',
};

describe('v7.11 Task 4：窗口边缘坐/靠在 VrmSeating 的接线（TR-4.1/TR-4.3）', () => {
  it('顶框 attached→sill：root 下沉/座垫/腿部 IK 复用现有入口；脱离 350ms 内淡出并只恢复一次腿骨', () => {
    const { bones, seating, anim, scene } = makeSeating();
    const prop = scene.getObjectByName('pet-seat-prop')!;
    scene.updateMatrixWorld(true);
    const standingFootQ = new THREE.Quaternion();
    bones.get('leftFoot')!.node.getWorldQuaternion(standingFootQ);
    seating.setWindowEdgeAnchor(SIT_POSE);
    for (let i = 0; i < 20; i += 1) seating.update(0.05);
    expect(seating.active).toBe(true);
    expect(seating.debug.windowSeat).toBe(true);
    expect(seating.debug.weight).toBe(1);
    expect(seating.depth).toBeGreaterThan(0.1);
    expect(prop.visible).toBe(true);
    expect(seating.debug.lean).toMatchObject({ active: false });
    expect(anim.applyPose).toHaveBeenCalledWith('pose.sit-sill', 1, expect.any(Number), false);
    const leftUpper = bones.get('leftUpperLeg')!;
    expect(leftUpper.node.quaternion.angleTo(leftUpper.baseQuat)).toBeGreaterThan(0.01);
    // 真实坐姿几何：大腿水平前伸、小腿垂直向下、身体与小腿水平相距约大腿长；坐面位于髋后方
    const rigInfo = seating.debug.rig as { thighLengthM: number; shinLengthM: number; forwardZ: 1 | -1 };
    scene.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(scene.matrixWorld).invert();
    const localOf = (name: string) => {
      const v = new THREE.Vector3();
      bones.get(name)!.node.getWorldPosition(v);
      return v.applyMatrix4(inv);
    };
    const hip = localOf('leftUpperLeg');
    const knee = localOf('leftLowerLeg');
    const ankle = localOf('leftFoot');
    expect(Math.abs(knee.y - hip.y)).toBeLessThan(0.06);
    expect(hip.z === knee.z || rigInfo.forwardZ * (knee.z - hip.z) > 0).toBe(true);
    expect(rigInfo.forwardZ * (knee.z - hip.z)).toBeGreaterThan(rigInfo.thighLengthM * 0.85);
    expect(Math.abs(ankle.z - knee.z)).toBeLessThan(0.05);
    expect(knee.y - ankle.y).toBeGreaterThan(rigInfo.shinLengthM * 0.9);
    expect(rigInfo.forwardZ * (ankle.z - hip.z)).toBeGreaterThan(rigInfo.thighLengthM * 0.85);
    // 坐面在髋后方（人物往后坐），前缘不超过髋中心
    expect(prop.position.z + prop.scale.z / 2).toBeLessThanOrEqual(hip.z + 1e-6);
    expect(prop.position.z).toBeLessThan(hip.z - prop.scale.z / 4);
    // 脚掌本地回到绑定朝向；小腿已消除绕轴扭转，脚掌世界朝向接近站立（朝前）且不扭转踝部
    const leftFoot = bones.get('leftFoot')!;
    expect(leftFoot.node.quaternion.angleTo(leftFoot.baseQuat)).toBeLessThan(1e-6);
    const sittingFootQ = new THREE.Quaternion();
    leftFoot.node.getWorldQuaternion(sittingFootQ);
    expect(sittingFootQ.angleTo(standingFootQ)).toBeLessThan(0.06);

    seating.setWindowEdgeAnchor(null);
    const copySpy = vi.spyOn(leftUpper.node.quaternion, 'copy');
    // 350ms 淡出：一次性跨过 BLEND_S → 权重归零并恢复一次（不再走 IK 写骨）
    seating.update(0.35);
    expect(seating.active).toBe(false);
    expect(seating.depth).toBe(0);
    expect(prop.visible).toBe(false);
    expect(leftUpper.node.quaternion.angleTo(leftUpper.baseQuat)).toBeLessThan(1e-6);
    expect(copySpy).toHaveBeenCalledTimes(1);
    // 已清零后再次 tick 不重复恢复
    seating.update(0.05);
    expect(copySpy).toHaveBeenCalledTimes(1);
    copySpy.mockRestore();
  });

  it('左右边缘→受控侧靠：只写 spine 侧倾，权重淡入淡出；VRM0 基准旋转下世界方向一致；脱附还原', () => {
    const vrm1 = makeSeating(0);
    vrm1.seating.setWindowEdgeAnchor(LEAN_POSE);
    for (let i = 0; i < 20; i += 1) vrm1.seating.update(0.05);
    expect(vrm1.seating.active).toBe(true);
    expect(vrm1.seating.debug.lean).toMatchObject({ active: true, weight: 1, fallback: null });
    expect(vrm1.seating.depth).toBe(0);
    const spine1 = vrm1.bones.get('spine')!;
    expect(spine1.node.quaternion.z).toBeLessThan(0);
    expect(spine1.node.quaternion.angleTo(spine1.baseQuat)).toBeCloseTo(0.2, 2);
    expect(vrm1.bones.get('leftUpperLeg')!.node.quaternion.angleTo(vrm1.bones.get('leftUpperLeg')!.baseQuat))
      .toBeLessThan(1e-6);

    // VRM0（rotateVRM0 后 scene.rotation.y=π）局部 +X 映射到世界 -X，符号翻转但世界侧一致
    const vrm0 = makeSeating(Math.PI);
    vrm0.seating.setWindowEdgeAnchor(LEAN_POSE);
    for (let i = 0; i < 20; i += 1) vrm0.seating.update(0.05);
    const spine0 = vrm0.bones.get('spine')!;
    expect(spine0.node.quaternion.z).toBeGreaterThan(0);
    expect(Math.abs(spine0.node.quaternion.z)).toBeCloseTo(Math.abs(spine1.node.quaternion.z), 6);

    vrm1.seating.setWindowEdgeAnchor(null);
    for (let i = 0; i < 8; i += 1) vrm1.seating.update(0.05);
    expect(vrm1.seating.active).toBe(false);
    expect(spine1.node.quaternion.angleTo(spine1.baseQuat)).toBeLessThan(1e-6);
  });

  it('缺腿/缺脚模型：顶框坐被禁用、侧靠回退站立且不写骨骼；映射非 attached 忽略', () => {
    const missing = makeSeating(0, false);
    missing.seating.setWindowEdgeAnchor(SIT_POSE);
    missing.seating.update(0.2);
    expect(missing.seating.active).toBe(false);
    expect(missing.seating.debug.windowSeat).toBe(false);
    missing.seating.setWindowEdgeAnchor(LEAN_POSE);
    for (let i = 0; i < 10; i += 1) missing.seating.update(0.05);
    expect(missing.seating.active).toBe(false);
    expect(missing.seating.debug.lean).toMatchObject({ active: false, fallback: 'missing-bones' });
    const spine = missing.bones.get('spine')!;
    expect(spine.node.quaternion.angleTo(spine.baseQuat)).toBeLessThan(1e-6);

    // 映射层只接受 attached；detached/paused 不产生姿态
    expect(mapWindowAnchorToEdgePose({
      status: 'detached', reason: 'user-takeover', edge: null, contact: null,
      actualSpeedDip: 0, targetSpeedDip: 0, movementId: null,
      petWindowGeneration: 1, anchorGeneration: 1, timestamp: 1,
    })).toBeNull();
  });
});

function makePoseLayer(rotationY = 0) {
  const rig = makeRig(rotationY, true);
  const layer = new VrmPoseLayer(rig.vrm, rig.bones);
  layer.captureBase();
  return { ...rig, layer };
}

function tick(layer: VrmPoseLayer, frames: number, dt = 1 / 30): void {
  for (let i = 0; i < frames; i += 1) {
    const t = i * dt;
    layer.resetOverlayBones();
    layer.captureMixerPose();
    layer.applyHeadOverlay(t, true, dt, 1);
    layer.applyBodyIdle(t, dt, false, true);
  }
}

describe('v7.11 Task 4：窗口坐/靠的 REST/root 基准与帧台账（TR-4.2）', () => {
  it('连续 fit/refit/resize/chibi 刷新 + 进出坐/靠：REST 不重捕获、root 基准不累积漂移、解绑后复位', () => {
    const { layer, scene } = makePoseLayer(0);
    const restBefore = layer.restSummary.hash;
    const baseY = scene.position.y;
    for (const pose of [SIT_POSE, LEAN_POSE]) {
      layer.setWindowEdgeAnchor(pose);
      tick(layer, 20);
      expect(layer.seated).toBe(true);
      for (let cycle = 0; cycle < 3; cycle += 1) {
        scene.scale.setScalar(cycle % 2 === 0 ? 0.9 : 1);
        layer.refreshSeating();
        layer.captureBase(cycle % 2 === 0);
        tick(layer, 6);
        expect(layer.restSummary.hash, `${pose.kind} cycle ${cycle}`).toBe(restBefore);
      }
      scene.scale.setScalar(1);
      layer.refreshSeating();
      tick(layer, 4);
      layer.setWindowEdgeAnchor(null);
      tick(layer, 15);
      expect(layer.seated).toBe(false);
      expect(Math.abs(scene.position.y - baseY), `${pose.kind} root baseline`).toBeLessThan(1e-4);
      expect(layer.restSummary.hash).toBe(restBefore);
    }
    // 坐姿中途 captureBase（refit）不把下沉量写进基准，脱离后仍回到原基准
    layer.setWindowEdgeAnchor(SIT_POSE);
    tick(layer, 20);
    expect(scene.position.y).toBeLessThan(baseY - 0.05);
    layer.captureBase(true);
    tick(layer, 6);
    layer.setWindowEdgeAnchor(null);
    tick(layer, 20);
    expect(Math.abs(scene.position.y - baseY)).toBeLessThan(1e-4);
  });

  it('帧台账：坐/靠 claim 覆盖 spine+双腿且优先于 idle/locomotion，不产生上半身/视线冲突', () => {
    const { layer } = makePoseLayer(0);
    const frames = new VrmFrameLedger(layer);
    const record = (kind: WindowEdgeSeatPose) => {
      layer.setWindowEdgeAnchor(kind);
      tick(layer, 20);
      frames.beginFrame({
        procedural: true, gazeWeight: 1, relaxWeight: 0, accent: null, reaction: null,
        locomotion: true, locomotionArms: false,
      });
      frames.commit(1);
      return frames.snapshot;
    };
    const sit = record(SIT_POSE);
    expect(sit.conflictCount).toBe(0);
    expect(sit.regions.find((r) => r.region === 'spine')?.winner).toMatchObject({
      owner: 'overlay:seat', intent: 'pose.sit-ready',
    });
    expect(sit.regions.find((r) => r.region === 'leftLeg')?.winner?.owner).toBe('overlay:seat');
    expect(sit.regions.find((r) => r.region === 'head')?.claims.some((c) => c.owner === 'overlay:gaze')).toBe(true);

    const lean = record(LEAN_POSE);
    expect(lean.conflictCount).toBe(0);
    expect(lean.regions.find((r) => r.region === 'spine')?.winner).toMatchObject({
      owner: 'overlay:seat', intent: 'pose.edge-lean',
    });
    for (const region of lean.regions) {
      expect(region.claims.some((c) => c.owner === 'locomotion:gait')).toBe(false);
      expect(region.conflicts).toEqual([]);
    }
  });
});
