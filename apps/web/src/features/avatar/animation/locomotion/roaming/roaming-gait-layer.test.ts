import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import type { PetRoamingMotionState } from '@wbfm/shared/pet';
import {
  deriveRoamingDipToMeters, isRoamingGaitBlocked, RoamingGaitLayer,
  ROAMING_ARM_SWING_SCALE, ROAMING_STOP_MAX_MS,
} from './roaming-gait-layer';
import { VrmFrameLedger } from '../../../vrm/overlay/vrm-frame-ledger';

function makeRig(): { vrm: VRM; nodes: Record<string, THREE.Object3D> } {
  const scene = new THREE.Scene();
  const map = new Map<string, THREE.Object3D>();
  const add = (name: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const node = new THREE.Object3D();
    node.position.set(x, y, z);
    parent.add(node);
    map.set(name, node);
    return node;
  };
  const hips = add('hips', scene, 0, 0.8, 0);
  const spine = add('spine', hips, 0, 0.1, 0);
  for (const side of ['left', 'right'] as const) {
    const x = side === 'left' ? 0.09 : -0.09;
    const upper = add(`${side}UpperLeg`, hips, x, 0, 0);
    const lower = add(`${side}LowerLeg`, upper, 0, -0.39, 0.04);
    const foot = add(`${side}Foot`, lower, 0, -0.39, -0.04);
    add(`${side}Toes`, foot, 0, 0, 0.07);
    const arm = add(`${side}UpperArm`, spine, side === 'left' ? 0.2 : -0.2, 0.4, 0);
    const lowerArm = add(`${side}LowerArm`, arm, 0, -0.25, 0);
    add(`${side}Hand`, lowerArm, 0, -0.2, 0);
  }
  scene.updateMatrixWorld(true);
  return {
    vrm: { scene, humanoid: { getNormalizedBoneNode: (name: string) => map.get(name) ?? null } } as unknown as VRM,
    nodes: Object.fromEntries(map),
  };
}

const moving = (over: Partial<PetRoamingMotionState> = {}): PetRoamingMotionState => ({
  kind: 'walk', active: true, moving: true, paused: false, movementId: 'roam-1',
  windowGeneration: 5, direction: 1, actualSpeedDip: 76.28, targetSpeedDip: 76.28,
  bounds: null, timestamp: 1000, receivedAt: 1000, ...over,
});
const stopped = (): PetRoamingMotionState => ({
  ...moving(), kind: 'stop', active: false, moving: false, direction: 1,
  actualSpeedDip: 0, targetSpeedDip: 0,
});

describe('v7.8 Task 5 产品漫游步态层（TR-5.2/5.3）', () => {
  it('标定换算与 Task 1 一致；持物/坐姿/script/睡眠等让位，faceAway/attention 不阻塞', () => {
    expect(deriveRoamingDipToMeters({ fov: 35, position: { z: 3 } }, 481)).toBeCloseTo(0.00393304, 6);
    const base = {
      sleeping: false, raised: false, seated: false, previewing: false, scriptBusy: false,
      behaviorBusy: false, accentBusy: false, reacting: false, stageMoving: false, propHold: false,
    };
    expect(isRoamingGaitBlocked(base)).toBe(false);
    for (const key of Object.keys(base) as Array<keyof typeof base>) {
      expect(isRoamingGaitBlocked({ ...base, [key]: true }), key).toBe(true);
    }
  });

  it('场景缩放/位移后 recapture 使用真实世界腿长与地面，不沿用未取景基准', () => {
    const { vrm, nodes } = makeRig();
    const layer = new RoamingGaitLayer(vrm, { fov: 35, position: { z: 3 } }, 481);
    layer.recapture();
    const before = layer.captureDebug!;
    expect(before.rig.upperLegLength).toBeGreaterThan(0.38);
    vrm.scene.scale.set(0.5, 0.5, 0.5);
    vrm.scene.position.set(2, -0.1, 3);
    vrm.scene.updateMatrixWorld(true);
    expect(layer.recapture()).toBe(true);
    const after = layer.captureDebug!;
    expect(after.rig.upperLegLength).toBeCloseTo(before.rig.upperLegLength * 0.5, 6);
    expect(after.origin.y).toBeCloseTo(before.origin.y * 0.5 - 0.1, 6);
    expect(after.hipsBaseWorld.x).toBeCloseTo(before.hipsBaseWorld.x * 0.5 + 2, 6);
    expect(nodes.leftUpperLeg!.getWorldPosition(new THREE.Vector3()).x)
      .toBeCloseTo(after.hipsBaseWorld.x + 0.045, 6);
  });

  it('行走中 fit/chibi 重捕获保留相位与 idle 基线，不把迈步姿态写成基准', () => {
    const { vrm, nodes } = makeRig();
    const layer = new RoamingGaitLayer(vrm, { fov: 35, position: { z: 3 } }, 481);
    layer.recapture();
    const motion = moving({ movementId: 'roam-resize' });
    for (let i = 0; i < 8; i += 1) layer.applyFrame(1 / 30, motion, false);
    const phaseBefore = layer.snapshot().phase;
    const speedBefore = layer.snapshot().speed;
    const idleLegQ = layer.captureDebug!.baselineLocal.get(nodes.leftUpperLeg!)!.quaternion.clone();
    expect(nodes.leftUpperLeg!.quaternion.angleTo(idleLegQ)).toBeGreaterThan(1e-5);
    vrm.scene.scale.set(0.9, 0.9, 0.9);
    vrm.scene.updateMatrixWorld(true);
    expect(layer.recapture()).toBe(true);
    expect(layer.snapshot().phase).toBeCloseTo(phaseBefore!, 8);
    expect(layer.snapshot().speed).toBeCloseTo(speedBefore, 8);
    expect(layer.baselineMovement).toBe('roam-resize');
    expect(layer.captureDebug!.baselineLocal.get(nodes.leftUpperLeg!)!.quaternion.angleTo(idleLegQ))
      .toBeLessThan(1e-6);
  });

  it('相机取景后重标定：构造时预取景 z=2.5 不锁死 dipToMeters', () => {
    const { vrm } = makeRig();
    const camera = { fov: 35, position: { z: 2.5 } };
    const layer = new RoamingGaitLayer(vrm, camera, 480);
    layer.recapture();
    const before = layer.snapshot().dipToMeters;
    expect(before).toBeCloseTo(0.00328436, 6);
    camera.position.z = 3;
    const after = layer.snapshot().dipToMeters;
    expect(after).toBeCloseTo(deriveRoamingDipToMeters({ fov: 35, position: { z: 3 } }, 480), 6);
    expect(after).toBeGreaterThan(before * 1.15);
  });

  it('写腿/脚/髋根与手臂反向摆动，脊柱保持基线；停止后 ≤300ms 收敛且之后不再写骨', () => {
    const { vrm, nodes } = makeRig();
    const spineBefore = nodes.spine!.quaternion.toArray();
    const armBefore = ['leftUpperArm', 'rightUpperArm'].map((name) => nodes[name]!.quaternion.toArray());
    const layer = new RoamingGaitLayer(vrm, { fov: 35, position: { z: 3 } }, 481);
    expect(layer.ready).toBe(false);
    expect(layer.recapture()).toBe(true);
    expect(layer.ready).toBe(true);
    const motion = moving();
    expect(layer.willClaim(motion, false)).toBe(true);
    nodes.leftUpperArm!.quaternion.setFromEuler(new THREE.Euler(0, 0, 1.1));
    const idleArmQ = nodes.leftUpperArm!.quaternion.clone();
    layer.applyFrame(1 / 30, { ...motion, movementId: 'roam-idle-baseline' }, false);
    expect(layer.baselineMovement).toBe('roam-idle-baseline');
    const capturedArmBase = layer.captureDebug?.baselineLocal.get(nodes.leftUpperArm!)?.quaternion;
    expect(capturedArmBase).toBeDefined();
    expect(capturedArmBase!.angleTo(idleArmQ)).toBeLessThan(1e-6);
    const baselineAfterStart = capturedArmBase!.clone();
    layer.applyFrame(1 / 30, { ...motion, movementId: 'roam-continues' }, false);
    expect(layer.baselineMovement).toBe('roam-continues');
    expect(layer.captureDebug?.baselineLocal.get(nodes.leftUpperArm!)?.quaternion)
      .toEqual(baselineAfterStart);
    const hipBefore = nodes.hips!.position.toArray();
    const footBefore = nodes.leftFoot!.getWorldPosition(new THREE.Vector3()).toArray();
    let applied = 0;
    for (let i = 0; i < 12; i += 1) {
      if (layer.applyFrame(1 / 30, motion, false)) applied += 1;
    }
    expect(applied).toBeGreaterThan(0);
    expect(layer.snapshot()).toMatchObject({ moving: true, direction: 1 });
    expect(layer.snapshot().yaw).toBeCloseTo(Math.PI / 2, 6);
    const moved = nodes.hips!.position.toArray().some((v, i) => Math.abs(v - hipBefore[i]!) > 1e-5) ||
      nodes.leftFoot!.getWorldPosition(new THREE.Vector3()).toArray()
        .some((v, i) => Math.abs(v - footBefore[i]!) > 1e-5);
    expect(moved).toBe(true);
    expect(nodes.spine!.quaternion.toArray()).toEqual(spineBefore);
    const armAfter = ['leftUpperArm', 'rightUpperArm'].map((name) => nodes[name]!.quaternion.toArray());
    expect(armAfter.some((q, i) => q.some((v, j) => Math.abs(v - (armBefore[i]?.[j] ?? 0)) > 1e-6))).toBe(true);

    const stopMotion = stopped();
    let frames = 0;
    let releasedMs: number | null = null;
    while (frames < 12) {
      frames += 1;
      layer.applyFrame(1 / 30, stopMotion, false);
      if (!layer.snapshot().moving && !layer.snapshot().settling) { releasedMs = (frames * 1000) / 30; break; }
    }
    expect(releasedMs).not.toBeNull();
    expect(releasedMs!).toBeLessThanOrEqual(ROAMING_STOP_MAX_MS);
    expect(layer.willClaim(stopMotion, false)).toBe(false);
    const framesAtRelease = layer.snapshot().appliedFrames;
    for (let i = 0; i < 5; i += 1) expect(layer.applyFrame(1 / 30, stopMotion, false)).toBe(false);
    expect(layer.snapshot().appliedFrames).toBe(framesAtRelease);
    layer.dispose();
  });

  it('让位时 willClaim=false 且不写骨；帧台账按实际写者 claim 腿和双臂', () => {
    const { vrm, nodes } = makeRig();
    const layer = new RoamingGaitLayer(vrm, { fov: 35, position: { z: 3 } }, 481);
    layer.recapture();
    const before = nodes.hips!.position.toArray();
    expect(layer.willClaim(moving(), true)).toBe(false);
    const beforeBlock = moving({ movementId: 'roam-before-block' });
    for (let i = 0; i < 16; i += 1) layer.applyFrame(1 / 30, beforeBlock, false);
    expect(layer.snapshot().speed).toBeGreaterThan(0);
    expect(layer.applyFrame(1 / 30, moving(), true)).toBe(false);
    expect(nodes.hips!.position.toArray()).not.toEqual(before);
    expect(layer.snapshot().speed).toBe(0);
    expect(layer.baselineMovement).toBeNull();
    expect(layer.willClaim(moving(), false)).toBe(true);

    const poseStub = {
      behavior: { id: null, weight: 0 }, behaviorClaims: [], stageStanceEnabled: false,
      seated: false, reacting: false, scriptMotion: null, accent: null,
    };
    const ledger = new VrmFrameLedger(poseStub as never);
    ledger.beginFrame({
      procedural: true, gazeWeight: 1, relaxWeight: 0, accent: null, reaction: null,
      propHold: null, scriptMotion: null, locomotion: true, locomotionArms: true,
    });
    ledger.commit(0);
    const snap = ledger.snapshot;
    const winner = (region: string) => snap.regions.find((r) => r.region === region)?.winner?.owner ?? null;
    expect(winner('leftLeg')).toBe('locomotion:gait');
    expect(winner('rightLeg')).toBe('locomotion:gait');
    expect(winner('spine')).not.toBe('locomotion:gait');
    expect(winner('leftArm')).toBe('locomotion:gait');
    expect(winner('rightArm')).toBe('locomotion:gait');
    expect(snap.conflictCount).toBe(0);

    const gestureLedger = new VrmFrameLedger(poseStub as never);
    gestureLedger.beginFrame({
      procedural: true, gazeWeight: 1, relaxWeight: 0, accent: null, reaction: null,
      propHold: null, scriptMotion: null, locomotion: true, locomotionArms: false,
    });
    gestureLedger.commit(0);
    const gestureWinner = (region: string) => gestureLedger.snapshot.regions
      .find((r) => r.region === region)?.winner?.owner ?? null;
    expect(gestureWinner('leftLeg')).toBe('locomotion:gait');
    expect(gestureWinner('leftArm')).not.toBe('locomotion:gait');

    // 持物/坐姿/scriptBusy 时即使误传 locomotion 也不 claim 腿
    const propLedger = new VrmFrameLedger({ ...poseStub, seated: true } as never);
    propLedger.beginFrame({
      procedural: true, gazeWeight: 0, relaxWeight: 0, accent: null, reaction: null,
      propHold: { hand: 'right', pose: 'hold' }, scriptMotion: 'script-1', locomotion: true,
    });
    propLedger.commit(0);
    expect(propLedger.snapshot.regions.find((r) => r.region === 'leftLeg')?.winner?.owner)
      .not.toBe('locomotion:gait');
  });
  it('从待机/让位重新起走第一帧双脚回到站立位，不沿用旧相位/根偏移', () => {
    const { vrm, nodes } = makeRig();
    const layer = new RoamingGaitLayer(vrm, { fov: 35, position: { z: 3 } }, 481);
    layer.recapture();
    const first = moving({ movementId: 'roam-first-a' });
    for (let i = 0; i < 45; i += 1) layer.applyFrame(1 / 30, first, false);
    layer.applyFrame(1 / 30, first, true);
    // 真实产品让位后由其它层写回待机站姿；这里把所有基线骨骼复位模拟待机。
    for (const [node, base] of layer.captureDebug!.baselineLocal) { node.position.copy(base.position); node.quaternion.copy(base.quaternion); }
    vrm.scene.updateMatrixWorld(true);
    // 起走先原地平滑转身：第一帧仍近正面站立（不瞬间切侧面），转身完成后双脚对齐行走朝向。
    const resumed = moving({ movementId: 'roam-first-b' });
    expect(layer.applyFrame(1 / 30, resumed, false)).toBe(true);
    expect(layer.snapshot().yaw).toBeLessThan(0.2);
    const lf = nodes.leftFoot!.getWorldPosition(new THREE.Vector3());
    const rf = nodes.rightFoot!.getWorldPosition(new THREE.Vector3());
    expect(Math.abs(lf.x - rf.x)).toBeGreaterThan(0.15);
    for (let i = 0; i < 12; i += 1) layer.applyFrame(1 / 30, resumed, false);
    expect(layer.snapshot().yaw).toBeCloseTo(Math.PI / 2, 6);
    nodes.leftFoot!.getWorldPosition(lf); nodes.rightFoot!.getWorldPosition(rf);
    expect(Math.abs(lf.x - rf.x)).toBeLessThan(0.03); expect(Math.abs(lf.y - rf.y)).toBeLessThan(0.02);
    layer.dispose();
  });
  it('同 movementId 停稳后反向起走：按新朝向重建站立位，不沿用旧方向落点', () => {
    const { vrm, nodes } = makeRig();
    const layer = new RoamingGaitLayer(vrm, { fov: 35, position: { z: 3 } }, 481);
    layer.recapture();
    const motion = moving({ movementId: 'roam-turn' });
    for (let i = 0; i < 30; i += 1) layer.applyFrame(1 / 30, motion, false);
    const stop = stopped();
    for (let i = 0; i < 30; i += 1) layer.applyFrame(1 / 30, stop, false);
    expect(layer.baselineMovement).toBeNull();
    for (const [node, base] of layer.captureDebug!.baselineLocal) { node.position.copy(base.position); node.quaternion.copy(base.quaternion); }
    vrm.scene.updateMatrixWorld(true);
    const turned = moving({ movementId: 'roam-turn', direction: -1, actualSpeedDip: 10 });
    expect(layer.applyFrame(1 / 30, turned, false)).toBe(true); expect(layer.snapshot().yaw).toBeGreaterThan(-0.2);
    for (let i = 0; i < 14; i += 1) layer.applyFrame(1 / 30, turned, false);
    expect(layer.snapshot().yaw).toBeCloseTo(-Math.PI / 2, 6);
    const lf = nodes.leftFoot!.getWorldPosition(new THREE.Vector3()); const rf = nodes.rightFoot!.getWorldPosition(new THREE.Vector3());
    expect(Math.abs(lf.x - rf.x)).toBeLessThan(0.03); // yaw=-π/2 时前向为 -X，两脚前向投影一致
    layer.dispose();
  });

  it('产品漫游摆臂按层内缩放收窄并以前后对称中心摆动，记录 blocked 快照供主进程暂停窗移', () => {
    const { vrm, nodes } = makeRig();
    const layer = new RoamingGaitLayer(vrm, { fov: 35, position: { z: 3 } }, 481);
    layer.recapture();
    const baseline = layer.captureDebug!.baselineLocal.get(nodes.leftUpperArm!)!.quaternion.clone();
    const motion = moving({ movementId: 'roam-arm-scale' });
    layer.applyFrame(1 / 30, motion, false);
    let maxAngle = 0;
    let maxForward = 0;
    let minForward = 0;
    for (let i = 0; i < 90; i += 1) {
      layer.applyFrame(1 / 30, motion, false);
      maxAngle = Math.max(maxAngle, nodes.leftUpperArm!.quaternion.angleTo(baseline));
      // yaw=+π/2 时身体前向为 +X；手腕相对肩的前向位移应前后对称（含中心偏置）。
      const shoulder = nodes.leftUpperArm!.getWorldPosition(new THREE.Vector3());
      const hand = nodes.leftHand!.getWorldPosition(new THREE.Vector3());
      const forward = hand.x - shoulder.x;
      maxForward = Math.max(maxForward, forward);
      minForward = Math.min(minForward, forward);
    }
    expect(maxAngle).toBeGreaterThan(0.08);
    expect(maxAngle).toBeLessThanOrEqual(0.48 * ROAMING_ARM_SWING_SCALE + 0.08);
    expect(ROAMING_ARM_SWING_SCALE).toBeLessThan(0.5);
    expect(maxForward).toBeGreaterThan(0.04);
    expect(minForward).toBeLessThan(-0.04);
    expect(Math.abs(maxForward + minForward)).toBeLessThan(0.03);
    layer.applyFrame(1 / 30, motion, true);
    expect(layer.snapshot().blocked).toBe(true);
    layer.applyFrame(1 / 30, motion, false);
    expect(layer.snapshot().blocked).toBe(false);
    layer.dispose();
  });
});
