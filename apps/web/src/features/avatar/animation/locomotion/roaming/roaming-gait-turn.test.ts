import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import type { PetRoamingMotionState } from '@wbfm/shared/pet';
import { RoamingGaitLayer } from './roaming-gait-layer';

function makeRig(): { vrm: VRM; nodes: Record<string, THREE.Object3D> } {
  const scene = new THREE.Scene();
  const map = new Map<string, THREE.Object3D>();
  const add = (name: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const node = new THREE.Object3D(); node.position.set(x, y, z); parent.add(node); map.set(name, node); return node;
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
const newLayer = () => {
  const rig = makeRig();
  return { ...rig, layer: new RoamingGaitLayer(rig.vrm, { fov: 35, position: { z: 3 } }, 481) };
};

describe('v7.10 漫游转身过渡与多轮起停不漂移', () => {
  it('从待机/让位重新起走第一帧仍近正面站立，转身完成后对齐行走朝向', () => {
    const { vrm, nodes, layer } = newLayer(); layer.recapture();
    const first = moving({ movementId: 'roam-first-a' });
    for (let i = 0; i < 45; i += 1) layer.applyFrame(1 / 30, first, false);
    layer.applyFrame(1 / 30, first, true);
    for (const [node, base] of layer.captureDebug!.baselineLocal) { node.position.copy(base.position); node.quaternion.copy(base.quaternion); }
    vrm.scene.updateMatrixWorld(true);
    const resumed = moving({ movementId: 'roam-first-b' });
    expect(layer.applyFrame(1 / 30, resumed, false)).toBe(true);
    expect(layer.snapshot().yaw).toBeLessThan(0.2);
    const lf = nodes.leftFoot!.getWorldPosition(new THREE.Vector3());
    const rf = nodes.rightFoot!.getWorldPosition(new THREE.Vector3());
    expect(Math.abs(lf.x - rf.x)).toBeGreaterThan(0.15);
    for (let i = 0; i < 21; i += 1) layer.applyFrame(1 / 30, resumed, false);
    expect(layer.snapshot().yaw).toBeCloseTo(Math.PI / 2, 6);
    nodes.leftFoot!.getWorldPosition(lf); nodes.rightFoot!.getWorldPosition(rf);
    expect(Math.abs(lf.x - rf.x)).toBeLessThan(0.03); expect(Math.abs(lf.y - rf.y)).toBeLessThan(0.02);
    layer.dispose();
  });

  it('同 movementId 停稳后反向起走：按新朝向重建站立位，不沿用旧方向落点', () => {
    const { vrm, nodes, layer } = newLayer(); layer.recapture();
    const motion = moving({ movementId: 'roam-turn' });
    for (let i = 0; i < 30; i += 1) layer.applyFrame(1 / 30, motion, false);
    const stop = stopped();
    for (let i = 0; i < 30; i += 1) layer.applyFrame(1 / 30, stop, false);
    expect(layer.baselineMovement).toBeNull();
    for (const [node, base] of layer.captureDebug!.baselineLocal) { node.position.copy(base.position); node.quaternion.copy(base.quaternion); }
    vrm.scene.updateMatrixWorld(true);
    const turned = moving({ movementId: 'roam-turn', direction: -1, actualSpeedDip: 10 });
    expect(layer.applyFrame(1 / 30, turned, false)).toBe(true); expect(layer.snapshot().yaw).toBeGreaterThan(-0.2);
    for (let i = 0; i < 21; i += 1) layer.applyFrame(1 / 30, turned, false);
    expect(layer.snapshot().yaw).toBeCloseTo(-Math.PI / 2, 6);
    const lf = nodes.leftFoot!.getWorldPosition(new THREE.Vector3()); const rf = nodes.rightFoot!.getWorldPosition(new THREE.Vector3());
    expect(Math.abs(lf.x - rf.x)).toBeLessThan(0.03);
    layer.dispose();
  });

  it('多轮起停不累计下沉：复用首次 idle 基线，站立转身不套步态下沉量', () => {
    const { nodes, layer } = newLayer(); layer.recapture();
    const baselineY = layer.captureDebug!.hipsBaseWorld.y;
    for (let c = 0; c < 3; c += 1) {
      const m = moving({ movementId: `roam-drift-${c}` });
      for (let i = 0; i < 45; i += 1) layer.applyFrame(1 / 30, m, false);
      for (let i = 0; i < 30; i += 1) layer.applyFrame(1 / 30, stopped(), false);
      expect(nodes.hips!.getWorldPosition(new THREE.Vector3()).y).toBeGreaterThan(baselineY - 0.005);
    }
    expect(layer.captureDebug!.hipsBaseWorld.y).toBeCloseTo(baselineY, 6);
    layer.dispose();
  });

  it('真机修复：预转身 turning 状态（窗口尚未移动、actualSpeed=0）先播完转身再进入步行', () => {
    const { layer } = newLayer(); layer.recapture();
    const turning = moving({
      kind: 'start', movementId: 'roam-preturn', moving: false, turning: true,
      actualSpeedDip: 0, targetSpeedDip: 140,
    });
    expect(layer.willClaim(turning, false)).toBe(true);
    expect(layer.applyFrame(1 / 30, turning, false)).toBe(true);
    expect(layer.snapshot().yaw).toBeLessThan(0.2);
    for (let i = 0; i < 21; i += 1) layer.applyFrame(1 / 30, turning, false);
    expect(layer.snapshot().yaw).toBeCloseTo(Math.PI / 2, 6);
    // 转身完成后窗口才起步：实测速度到达仍保持行走朝向
    const walking = moving({
      kind: 'walk', movementId: 'roam-preturn', actualSpeedDip: 140, targetSpeedDip: 140,
    });
    expect(layer.applyFrame(1 / 30, walking, false)).toBe(true);
    expect(layer.snapshot().yaw).toBeCloseTo(Math.PI / 2, 6);
    layer.dispose();
  });
});
