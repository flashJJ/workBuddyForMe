import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { GaitWorkbench } from '../locomotion-workbench';
import {
  LOCOMOTION_STUB_CHANNELS, buildLocomotionCompatibilityFrame, resolveLocomotionOwnership,
  type LocomotionStubActivity,
} from '../compat/ownership';

function makeRig(): { vrm: VRM; nodes: Record<string, THREE.Object3D>; names: string[] } {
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
    const lower = add(`${side}LowerLeg`, upper, 0, -0.39, 0.09);
    const foot = add(`${side}Foot`, lower, 0, -0.39, -0.09);
    add(`${side}Toes`, foot, 0, 0, 0.07);
    const arm = add(`${side}UpperArm`, spine, side === 'left' ? 0.2 : -0.2, 0.4, 0);
    add(`${side}LowerArm`, arm, 0, -0.25, 0);
  }
  scene.updateMatrixWorld(true);
  const humanoid = { getNormalizedBoneNode: (name: string) => map.get(name) ?? null };
  return {
    vrm: { scene, humanoid } as unknown as VRM,
    nodes: Object.fromEntries(map),
    names: ['hips', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg',
      'leftFoot', 'rightFoot', 'leftUpperArm', 'rightUpperArm', 'spine', 'leftLowerArm', 'rightLowerArm'],
  };
}

const ALL_STUBS: LocomotionStubActivity = Object.fromEntries(
  LOCOMOTION_STUB_CHANNELS.map((channel) => [channel, true]),
);

describe('v7.8 Task 3 兼容性：locomotion 只拥有腿/脚/髋根，上半身表演活跃时让位', () => {
  it('任一 stub 活跃即 yield 脊柱与上臂/前臂；无 stub 时保留步态上半身摆动', () => {
    const free = resolveLocomotionOwnership({});
    expect(free.upperBodyYielded).toBe(false);
    expect(free.legs).toBe(true);
    expect(free.hipsRoot).toBe(true);
    expect(free.ownedBones).toContain('spine');
    expect(free.ownedBones).toContain('leftUpperArm');
    for (const channel of LOCOMOTION_STUB_CHANNELS) {
      const one = resolveLocomotionOwnership({ [channel]: true });
      expect(one.upperBodyYielded, channel).toBe(true);
      expect(one.activeStubs, channel).toEqual([channel]);
      expect(one.spine, channel).toBe(false);
      expect(one.arms, channel).toBe(false);
      expect(one.ownedBones, channel).not.toContain('spine');
      expect(one.ownedBones, channel).not.toContain('leftUpperArm');
      expect(one.ownedBones, channel).not.toContain('rightLowerArm');
      expect(one.ownedBones, channel).toContain('leftFoot');
      expect(one.ownedBones, channel).toContain('rightFoot');
    }
    const all = resolveLocomotionOwnership(ALL_STUBS);
    expect(all.activeStubs).toEqual([...LOCOMOTION_STUB_CHANNELS]);
  });

  it('帧台账 claim 契约：无同优先级冲突；stub 活跃时 locomotion 不 claim 脊柱/手臂', () => {
    const free = buildLocomotionCompatibilityFrame({});
    expect(free.ledger.conflictCount).toBe(0);
    const freeLocomotion = free.claims.filter((claim) => claim.owner === 'locomotion:gait');
    expect(freeLocomotion.map((claim) => claim.region).sort()).toEqual(
      ['leftArm', 'leftLeg', 'rightArm', 'rightLeg', 'spine']);
    for (const channel of LOCOMOTION_STUB_CHANNELS) {
      const frame = buildLocomotionCompatibilityFrame({ [channel]: true });
      expect(frame.ledger.conflictCount, channel).toBe(0);
      const locomotionRegions = frame.claims
        .filter((claim) => claim.owner === 'locomotion:gait').map((claim) => claim.region).sort();
      expect(locomotionRegions, channel).toEqual(['leftLeg', 'rightLeg']);
      expect(frame.plan.conflictCount, channel).toBe(0);
    }
    const all = buildLocomotionCompatibilityFrame(ALL_STUBS);
    expect(all.ledger.conflictCount).toBe(0);
    expect(all.claims.filter((claim) => claim.owner === 'locomotion:gait').map((claim) => claim.region))
      .toEqual(['leftLeg', 'rightLeg']);
    const armWinner = all.ledger.regions.find((entry) => entry.region === 'leftArm')?.winner;
    expect(armWinner?.owner).toBe('stub:prop');
    const spineWinner = all.ledger.regions.find((entry) => entry.region === 'spine')?.winner;
    expect(spineWinner?.owner).toBe('stub:sit');
  });

  it('stub 活跃时工装不改写脊柱/上臂/前臂且 restore 保留；释放后恢复完整步态与基线', () => {
    const { vrm, nodes, names } = makeRig();
    const baseline = names.map((name) => [...nodes[name]!.position.toArray(), ...nodes[name]!.quaternion.toArray()]);
    const workbench = new GaitWorkbench(vrm);
    expect(workbench.start({ speed: 0.3 }, {})).toBe(true);
    for (let i = 0; i < 20; i += 1) workbench.step(1 / 30);
    expect(workbench.snapshot().compatibility.upperBodyYielded).toBe(false);
    expect(workbench.snapshot().touchedBones).toBe(12);
    expect(workbench.setStubActivity(ALL_STUBS).upperBodyYielded).toBe(true);
    const stubNames = ['spine', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm'];
    const stubValues = new Map<string, { position: number[]; quaternion: number[] }>();
    for (const name of stubNames) {
      const node = nodes[name]!;
      node.position.set(0.11, 0.22, 0.33);
      node.quaternion.set(0.1, 0.2, 0.3, 0.9273618495).normalize();
      stubValues.set(name, { position: node.position.toArray(), quaternion: node.quaternion.toArray() });
    }
    const hipsBefore = nodes.hips!.position.toArray();
    const footBefore = nodes.leftFoot!.getWorldPosition(new THREE.Vector3()).toArray();
    const yielded = workbench.step(1 / 30)!;
    expect(yielded.compatibility.upperBodyYielded).toBe(true);
    expect(yielded.touchedBones).toBe(7);
    expect(yielded.degradedFrames).toBe(0);
    expect(yielded.errors).toBe(0);
    for (const name of stubNames) {
      const node = nodes[name]!;
      expect(node.position.toArray()).toEqual(stubValues.get(name)!.position);
      expect(node.quaternion.toArray()).toEqual(stubValues.get(name)!.quaternion);
    }
    const hipsChanged = nodes.hips!.position.toArray().some((v, i) => Math.abs(v - hipsBefore[i]!) > 1e-6);
    const footMoved = nodes.leftFoot!.getWorldPosition(new THREE.Vector3()).toArray()
      .some((v, i) => Math.abs(v - footBefore[i]!) > 1e-6);
    expect(hipsChanged || footMoved).toBe(true);
    expect(workbench.restore()).toBe(true);
    for (const name of stubNames) {
      expect(nodes[name]!.quaternion.toArray()).toEqual(stubValues.get(name)!.quaternion);
    }
    expect(workbench.setStubActivity({}).upperBodyYielded).toBe(false);
    expect(workbench.restore()).toBe(true);
    expect(workbench.snapshot().baselineRestored).toBe(true);
    expect(names.map((name) => [...nodes[name]!.position.toArray(), ...nodes[name]!.quaternion.toArray()]))
      .toEqual(baseline);
    workbench.dispose();
  });
});
