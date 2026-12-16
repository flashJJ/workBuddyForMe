import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import type { PetRoamingMotionState } from '@wbfm/shared/pet';
import {
  deriveRoamingDipToMeters, isRoamingGaitBlocked, RoamingGaitLayer, ROAMING_STOP_MAX_MS,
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
    add(`${side}LowerArm`, arm, 0, -0.25, 0);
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

  it('相机取景后重标定：构造时预取景 z=2.5 不锁死 dipToMeters', () => {
    const { vrm } = makeRig();
    const camera = { fov: 35, position: { z: 2.5 } };
    const layer = new RoamingGaitLayer(vrm, camera, 480);
    const before = layer.snapshot().dipToMeters;
    expect(before).toBeCloseTo(0.00328436, 6);
    camera.position.z = 3;
    const after = layer.snapshot().dipToMeters;
    expect(after).toBeCloseTo(deriveRoamingDipToMeters({ fov: 35, position: { z: 3 } }, 480), 6);
    expect(after).toBeGreaterThan(before * 1.15);
  });

  it('仅写腿/脚/髋根（上半身保持基线）；停止后 ≤300ms 收敛且之后不再写骨', () => {
    const { vrm, nodes } = makeRig();
    const upperBefore = ['spine', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm']
      .map((name) => nodes[name]!.quaternion.toArray());
    const layer = new RoamingGaitLayer(vrm, { fov: 35, position: { z: 3 } }, 481);
    expect(layer.ready).toBe(true);
    const motion = moving();
    expect(layer.willClaim(motion, false)).toBe(true);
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
    const upperAfter = ['spine', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm']
      .map((name) => nodes[name]!.quaternion.toArray());
    expect(upperAfter).toEqual(upperBefore);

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

  it('让位时 willClaim=false 且不写骨；帧台账仅 claim 左右腿/脚，不覆盖上半身', () => {
    const { vrm, nodes } = makeRig();
    const layer = new RoamingGaitLayer(vrm, { fov: 35, position: { z: 3 } }, 481);
    const before = nodes.hips!.position.toArray();
    expect(layer.willClaim(moving(), true)).toBe(false);
    expect(layer.applyFrame(1 / 30, moving(), true)).toBe(false);
    expect(nodes.hips!.position.toArray()).toEqual(before);

    const poseStub = {
      behavior: { id: null, weight: 0 }, behaviorClaims: [], stageStanceEnabled: false,
      seated: false, reacting: false, scriptMotion: null, accent: null,
    };
    const ledger = new VrmFrameLedger(poseStub as never);
    ledger.beginFrame({
      procedural: true, gazeWeight: 1, relaxWeight: 0, accent: null, reaction: null,
      propHold: null, scriptMotion: null, locomotion: true,
    });
    ledger.commit(0);
    const snap = ledger.snapshot;
    const winner = (region: string) => snap.regions.find((r) => r.region === region)?.winner?.owner ?? null;
    expect(winner('leftLeg')).toBe('locomotion:gait');
    expect(winner('rightLeg')).toBe('locomotion:gait');
    expect(winner('spine')).not.toBe('locomotion:gait');
    expect(winner('leftArm')).not.toBe('locomotion:gait');
    expect(winner('rightArm')).not.toBe('locomotion:gait');
    expect(snap.conflictCount).toBe(0);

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
});
