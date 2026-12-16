import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { GaitWorkbench } from '../locomotion-workbench';

function makeRig(): {
  vrm: VRM;
  scene: THREE.Scene;
  nodes: Record<string, THREE.Object3D>;
  touchedNames: string[];
} {
  const scene = new THREE.Scene();
  const map = new Map<string, THREE.Object3D>();
  const add = (name: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const node = new THREE.Object3D();
    node.name = name;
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
    const lower = add(`${side}LowerLeg`, upper, 0, -0.39, 0.09);
    const foot = add(`${side}Foot`, lower, 0, -0.39, -0.09);
    add(`${side}Toes`, foot, 0, 0, 0.07);
    const arm = add(`${side}UpperArm`, spine, side === 'left' ? 0.2 : -0.2, 0.4, 0);
    add(`${side}LowerArm`, arm, 0, -0.25, 0);
  }
  scene.updateMatrixWorld(true);
  const humanoid = {
    getNormalizedBoneNode: (name: string) => map.get(name) ?? null,
  };
  return {
    vrm: { scene, humanoid } as unknown as VRM,
    scene,
    nodes: Object.fromEntries(map),
    touchedNames: ['hips', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg',
      'leftFoot', 'rightFoot', 'leftUpperArm', 'rightUpperArm', 'spine', 'leftLowerArm', 'rightLowerArm'],
  };
}

function snapshotTransforms(nodes: Record<string, THREE.Object3D>, names: string[]) {
  return names.map((name) => {
    const node = nodes[name]!;
    return [...node.position.toArray(), ...node.quaternion.toArray()];
  });
}

describe('v7.8 Task 2 隔离步态工装（additive:false）', () => {
  it('真实骨架链上步行：无 degraded/NaN、膝向前、摆臂反向、脚位置随目标移动', () => {
    const { vrm, nodes, touchedNames } = makeRig();
    const baseline = snapshotTransforms(nodes, touchedNames);
    const workbench = new GaitWorkbench(vrm, { readRest: () => ({ hash: 'rest-a' }) });
    expect(workbench.start({ speed: 0.3 }, { swingHeight: 0.06 })).toBe(true);
    const initial = workbench.snapshot();
    expect(initial.active).toBe(true);
    expect(initial.applyMode).toBe('additive:false-baseline-reset');
    expect(initial.touchedBones).toBe(12);

    let maxSwingY = -Infinity;
    let armSwingSeen = 0;
    let spineTwistSeen = 0;
    for (let i = 0; i < 90; i += 1) {
      const snap = workbench.step(1 / 60)!;
      expect(snap).not.toBeNull();
      expect(snap.degradedFrames).toBe(0);
      expect(snap.errors).toBe(0);
      for (const side of ['left', 'right'] as const) {
        expect(Number.isFinite(snap.kneeBendDeg[side]!)).toBe(true);
        expect(snap.kneeBendDeg[side]!).toBeGreaterThan(5);
        expect(snap.kneeBendDeg[side]!).toBeLessThan(150);
        const upper = nodes[`${side}UpperLeg`]!.getWorldPosition(new THREE.Vector3());
        const knee = nodes[`${side}LowerLeg`]!.getWorldPosition(new THREE.Vector3());
        const foot = nodes[`${side}Foot`]!.getWorldPosition(new THREE.Vector3());
        const midZ = (upper.z + foot.z) / 2;
        expect(knee.z).toBeGreaterThan(midZ - 0.02);
        maxSwingY = Math.max(maxSwingY, foot.y);
        const arm = nodes[`${side}UpperArm`]!;
        if (Math.abs(arm.quaternion.x) > 0.01) armSwingSeen += 1;
      }
      const leftArm = nodes.leftUpperArm!.quaternion;
      const rightArm = nodes.rightUpperArm!.quaternion;
      expect(leftArm.x).toBeCloseTo(-rightArm.x, 6);
      expect(Number.isFinite(leftArm.x) && Number.isFinite(rightArm.x)).toBe(true);
      if (Math.abs(nodes.spine!.quaternion.y) > 0.005) spineTwistSeen += 1;
    }
    expect(maxSwingY).toBeGreaterThan(0.02);
    expect(armSwingSeen).toBeGreaterThan(10);
    expect(spineTwistSeen).toBeGreaterThan(5);
    expect(workbench.snapshot().rest.beforeEqualsNow).toBe(true);
    expect(workbench.restore()).toBe(true);
    expect(workbench.snapshot().baselineRestored).toBe(true);
    expect(workbench.snapshot().rest.unchanged).toBe(true);
    expect(snapshotTransforms(nodes, touchedNames)).toEqual(baseline);
    workbench.dispose();
  });

  it('additive:false：重复 step(0) 不累积增量，姿态保持一致', () => {
    const { vrm, nodes } = makeRig();
    const workbench = new GaitWorkbench(vrm);
    expect(workbench.start({ speed: 0.25 })).toBe(true);
    workbench.step(1 / 60);
    workbench.step(1 / 60);
    const before = snapshotTransforms(nodes, ['hips', 'leftUpperLeg', 'leftLowerLeg',
      'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'leftUpperArm', 'rightUpperArm']);
    const a = workbench.step(0);
    const b = workbench.step(0);
    expect(a?.phase).toBe(b?.phase);
    const after = snapshotTransforms(nodes, ['hips', 'leftUpperLeg', 'leftLowerLeg',
      'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'leftUpperArm', 'rightUpperArm']);
    for (let i = 0; i < before.length; i += 1) {
      for (let j = 0; j < before[i]!.length; j += 1) {
        expect(after[i]![j]).toBeCloseTo(before[i]![j]!, 10);
      }
    }
    workbench.dispose();
  });

  it('停止后恢复捕获基线；缺少必需骨时 start 返回 false', () => {
    const { vrm } = makeRig();
    const empty = { scene: new THREE.Scene(), humanoid: { getNormalizedBoneNode: () => null } } as unknown as VRM;
    expect(new GaitWorkbench(empty).start({ speed: 0 })).toBe(false);
    const workbench = new GaitWorkbench(vrm);
    expect(workbench.start({ speed: 0 })).toBe(true);
    const idle = workbench.step(1 / 60)!;
    expect(idle.speed).toBe(0);
    expect(idle.degradedFrames).toBe(0);
    expect(workbench.restore()).toBe(true);
    expect(workbench.snapshot().active).toBe(false);
  });

  it('pose.yaw 模型朝向映射：转身时髋/脚/摆臂随 yaw 旋转，无 degraded 且可恢复基线', () => {
    const { vrm, nodes, touchedNames } = makeRig();
    const baseline = snapshotTransforms(nodes, touchedNames);
    const workbench = new GaitWorkbench(vrm);
    expect(workbench.start({ speed: 0.15, turnRate: 1.0 }, {})).toBe(true);
    let snap = workbench.snapshot();
    const steps = 47;
    for (let i = 0; i < steps; i += 1) snap = workbench.step(1 / 30)!;
    const yaw = snap.yaw!;
    expect(yaw).toBeGreaterThan(1.55);
    expect(yaw).toBeLessThan(1.6);
    expect(snap.degradedFrames).toBe(0);
    expect(snap.errors).toBe(0);
    const leftFoot = nodes.leftFoot!.getWorldPosition(new THREE.Vector3());
    const rightFoot = nodes.rightFoot!.getWorldPosition(new THREE.Vector3());
    const separation = leftFoot.clone().sub(rightFoot);
    separation.y = 0;
    separation.normalize();
    const expectedLeft = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    // 摆动/支撑相位差会给脚前后分量，左右分离方向仍应贴近 yaw 旋转后的体侧轴。
    expect(separation.dot(expectedLeft)).toBeGreaterThan(0.95);
    const hips = nodes.hips!;
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(hips.getWorldQuaternion(new THREE.Quaternion()));
    forward.y = 0;
    forward.normalize();
    const expectedForward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    expect(forward.dot(expectedForward)).toBeGreaterThan(0.99);
    expect(workbench.restore()).toBe(true);
    expect(workbench.snapshot().baselineRestored).toBe(true);
    expect(snapshotTransforms(nodes, touchedNames)).toEqual(baseline);
    workbench.dispose();
  });

  it('single-pass 渲染模式：advance 不额外 render，渲染前恢复缓存姿态并只 update raw 一次', () => {
    const { vrm, nodes } = makeRig();
    const calls: Array<[string, number?]> = [];
    const bridge = {
      elapsed: () => 0,
      update: (dt: number) => { calls.push(['update', dt]); },
      render: () => { calls.push(['render']); },
    };
    const workbench = new GaitWorkbench(vrm, { render: bridge, manualStep: true, singlePass: true });
    expect(workbench.start({ speed: 0.3 })).toBe(true);
    calls.length = 0;
    const snap = workbench.advance(1 / 30, { speed: 0.3 });
    expect(snap?.renderMode).toBe('single-pass');
    expect(calls).toEqual([]);
    const gait = snapshotTransforms(nodes, ['hips', 'leftUpperLeg', 'leftFoot', 'leftUpperArm']);
    for (const name of ['hips', 'leftUpperLeg', 'leftUpperLeg', 'leftFoot', 'leftUpperArm', 'rightUpperArm']) {
      nodes[name]?.position.set(1.2, 3.4, 5.6);
      nodes[name]?.quaternion.set(0, 0, 0, 1);
    }
    expect(workbench.prepareSinglePassRender()).toBe(true);
    expect(calls).toEqual([['update', 0]]);
    expect(snapshotTransforms(nodes, ['hips', 'leftUpperLeg', 'leftFoot', 'leftUpperArm'])).toEqual(gait);
    expect(workbench.restore()).toBe(true);
    workbench.dispose();
  });
});
