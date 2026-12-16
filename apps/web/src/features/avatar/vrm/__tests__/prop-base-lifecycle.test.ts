import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { CAMERA_RIG_VIEWS } from '@wbfm/shared/schemas';
import { FINGER_SEGMENTS } from '@wbfm/motion/poses';
import { describe, expect, it } from 'vitest';
import { VrmAnimationRuntime } from '../../animation/adapters/vrm';
import type { BoneQuat } from '../../animation/contracts';
import type { NormalizedBoneRef } from '../../pose/bones';
import { VrmPoseLayer } from '../vrm-pose-layer';
import { createCanvasFit } from '../vrm-fit';

/**
 * E0/E2（v6.18 M9）：握伞 grip 与 Skeleton.base 生命周期。
 * E0 验证 capture 后再握是否二次叠加；E2 走真实 createCanvasFit/onFit 链。
 * 写入使用真实 VrmPoseLayer，不用简化欧拉 pose 代替。
 */

const HOLD_POSE = 'pose.hold-umbrella';
const MAX_IDENTITY_ERROR = 1e-6;
const FIT_BOUNDS = {
  min: new THREE.Vector3(-0.3, 0, 0),
  max: new THREE.Vector3(0.3, 1.6, 0),
};

function makeRig(): {
  scene: THREE.Object3D;
  layer: VrmPoseLayer;
  runtime: VrmAnimationRuntime;
  bones: Map<string, NormalizedBoneRef>;
  fingerNames: string[];
} {
  const scene = new THREE.Object3D();
  const bones = new Map<string, NormalizedBoneRef>();
  const nodes = new Map<string, THREE.Object3D>();

  const add = (name: string, parent: string | null, position: [number, number, number]): void => {
    const node = new THREE.Object3D();
    node.position.set(...position);
    (parent ? nodes.get(parent)! : scene).add(node);
    nodes.set(name, node);
    bones.set(name, { name, node, baseQuat: node.quaternion.clone() });
  };

  add('spine', null, [0, 0.9, 0]);
  add('rightShoulder', 'spine', [-0.05, 0.2, 0]);
  add('rightUpperArm', 'rightShoulder', [-0.12, 0, 0]);
  add('rightLowerArm', 'rightUpperArm', [-0.26, 0, 0]);
  add('rightHand', 'rightLowerArm', [-0.25, 0, 0]);

  const fingerNames: string[] = [];
  for (const segments of Object.values(FINGER_SEGMENTS)) {
    segments.forEach((segment, index) => {
      const name = `right${segment}`;
      const parent = index === 0 ? 'rightHand' : `right${segments[index - 1]}`;
      add(name, parent, [0.02, 0, 0]);
      fingerNames.push(name);
    });
  }

  const layer = new VrmPoseLayer({ scene, lookAt: null } as unknown as VRM, bones);
  layer.captureBase();
  // 仅取证读取内部 Skeleton；写入仍走公开 applyPropHold / captureBase。
  const runtime = (layer as unknown as { anim: VrmAnimationRuntime }).anim;
  return { scene, layer, runtime, bones, fingerNames };
}

function quaternionOf(q: Readonly<BoneQuat>): THREE.Quaternion {
  return new THREE.Quaternion(q.x, q.y, q.z, q.w);
}

function baseError(runtime: VrmAnimationRuntime, bones: Map<string, NormalizedBoneRef>, names: readonly string[]): number {
  let max = 0;
  for (const name of names) {
    const base = runtime.skeleton.baseOf(name);
    const rest = bones.get(name)?.baseQuat;
    if (!base || !rest) continue;
    max = Math.max(max, quaternionOf(base).angleTo(rest));
  }
  return max;
}

function baseSnapshot(runtime: VrmAnimationRuntime, names: readonly string[]): Map<string, THREE.Quaternion> {
  const snapshot = new Map<string, THREE.Quaternion>();
  for (const name of names) {
    const base = runtime.skeleton.baseOf(name);
    if (base) snapshot.set(name, quaternionOf(base));
  }
  return snapshot;
}

function maxBaseDelta(
  before: ReadonlyMap<string, THREE.Quaternion>,
  runtime: VrmAnimationRuntime,
  names: readonly string[],
): number {
  let max = 0;
  for (const name of names) {
    const previous = before.get(name);
    const base = runtime.skeleton.baseOf(name);
    if (previous && base) max = Math.max(max, previous.angleTo(quaternionOf(base)));
  }
  return max;
}

function nodeBaseGap(runtime: VrmAnimationRuntime, bones: Map<string, NormalizedBoneRef>, names: readonly string[]): number {
  let max = 0;
  for (const name of names) {
    const base = runtime.skeleton.baseOf(name);
    const node = bones.get(name)?.node;
    if (!base || !node) continue;
    max = Math.max(max, quaternionOf(base).angleTo(node.quaternion));
  }
  return max;
}

function handSnapshot(bones: Map<string, NormalizedBoneRef>, names: readonly string[]): Map<string, THREE.Quaternion> {
  return new Map(names.map((name) => [name, bones.get(name)!.node.quaternion.clone()]));
}

function maxQuaternionDelta(
  before: ReadonlyMap<string, THREE.Quaternion>,
  bones: Map<string, NormalizedBoneRef>,
): number {
  let max = 0;
  for (const [name, previous] of before) {
    max = Math.max(max, previous.angleTo(bones.get(name)!.node.quaternion));
  }
  return max;
}

function jointAngles(bones: Map<string, NormalizedBoneRef>): Record<string, number> {
  const angles: Record<string, number> = {};
  for (const segments of Object.values(FINGER_SEGMENTS)) {
    for (const segment of segments) {
      const name = `right${segment}`;
      const ref = bones.get(name)!;
      angles[segment] = Number(ref.node.quaternion.angleTo(ref.baseQuat).toFixed(6));
    }
  }
  return angles;
}

function runE0(recaptureInHold: boolean) {
  const { layer, runtime, bones, fingerNames } = makeRig();
  layer.applyPropHold(HOLD_POSE, 'right');
  const first = handSnapshot(bones, fingerNames);
  const firstAngles = jointAngles(bones);

  // 对照组：不刷新 base，每帧重放同一个绝对握型。
  layer.applyPropHold(HOLD_POSE, 'right');
  const repeatWithoutCapture = maxQuaternionDelta(first, bones);

  if (!recaptureInHold) {
    return { repeatWithoutCapture };
  }

  // 实验组：模拟 onFit/resize → captureBaseScale 发生在握姿中。
  layer.captureBase(true);
  const capturedBaseError = baseError(runtime, bones, fingerNames);
  layer.applyPropHold(HOLD_POSE, 'right');
  const afterRecapture = maxQuaternionDelta(first, bones);
  const secondAngles = jointAngles(bones);

  return {
    repeatWithoutCapture,
    capturedBaseError,
    gripDeltaAfterRecapture: afterRecapture,
    firstAngles,
    secondAngles,
  };
}

/**
 * E2：真实 createCanvasFit.refit → fitVrmToCamera → onFit → captureBaseScale 链。
 * 每轮：握型稳态快照 → 切机位 refit → 模拟下一帧 prop:hold 重放。
 */
function runE2() {
  const { scene, layer, runtime, bones, fingerNames } = makeRig();
  const camera = new THREE.PerspectiveCamera(35, 260 / 400, 0.1, 100);
  const host = { offsetWidth: 800, offsetHeight: 600, clientWidth: 800, clientHeight: 600 } as HTMLElement;
  let preset: keyof typeof CAMERA_RIG_VIEWS = 'wide';
  let fitCount = 0;
  const controller = {
    primeForFit: () => FIT_BOUNDS,
    captureBaseScale: (fromFit?: boolean) => layer.captureBase(fromFit),
  };

  const fit = createCanvasFit({
    host,
    camera,
    renderer: {} as never,
    getVrm: () => ({ scene } as unknown as VRM),
    getController: () => controller,
    getPetSize: () => 'md',
    isPet: () => false,
    getCameraRig: () => CAMERA_RIG_VIEWS[preset],
    // 与 vrm-session.ts onFit 相同：取景完成后刷新 controller 基准。
    onFit: () => {
      fitCount += 1;
      controller.captureBaseScale(true);
    },
  });

  const rounds: Array<Record<string, number | string>> = [];
  layer.applyPropHold(HOLD_POSE, 'right');
  const firstGrip = handSnapshot(bones, fingerNames);

  for (const next of ['wide', 'close', 'wide'] as const) {
    preset = next;
    const before = handSnapshot(bones, fingerNames);
    const baseBefore = baseError(runtime, bones, fingerNames);
    const baseSnapshotBefore = baseSnapshot(runtime, fingerNames);
    const nodeBaseBefore = nodeBaseGap(runtime, bones, fingerNames);
    fit.refit();
    const baseAfter = baseError(runtime, bones, fingerNames);
    const baseStep = maxBaseDelta(baseSnapshotBefore, runtime, fingerNames);
    const nodeBaseAfter = nodeBaseGap(runtime, bones, fingerNames);
    const afterFit = maxQuaternionDelta(before, bones);

    // 下一帧 prop:hold 重放；E2 关注 refit 后这次写入是否发生跳变。
    layer.applyPropHold(HOLD_POSE, 'right');
    const afterGrip = maxQuaternionDelta(before, bones);
    const cumulativeGrip = maxQuaternionDelta(firstGrip, bones);
    const index = bones.get('rightIndexProximal')!.node.quaternion.angleTo(
      bones.get('rightIndexProximal')!.baseQuat,
    );
    rounds.push({
      preset: next,
      fov: camera.fov,
      fitCount,
      baseBefore,
      baseAfter,
      baseStep,
      nodeBaseBefore,
      nodeBaseAfter,
      afterFit,
      afterGrip,
      cumulativeGrip,
      indexProximalAngle: Number(index.toFixed(6)),
    });
  }
  fit.dispose();
  return rounds;
}

describe('v7.7 TR-1.6 dev root yaw 注入', () => {
  it('同帧进入 rootYaw/delta/scene，清除回 0，非法拒绝', () => {
    const { scene, layer } = makeRig(); layer.setSleeping(true); const restHash = layer.restSummary.hash;
    expect(layer.setDevRootYaw(Number.NaN)).toBe(false); expect(layer.setDevRootYaw(7)).toBe(false);
    expect(layer.setDevRootYaw(0.35)).toBe(true);
    layer.advanceFrame(1 / 30); const frame = layer.freezeOrientation(0, 1 / 30, true);
    layer.applyHeadOverlay(0, true, 1 / 30, 1); layer.applyBodyIdle(0, 1 / 30, false, true);
    expect(frame.rootYaw).toBeCloseTo(0.35, 6); expect(frame.delta).toBeCloseTo(0.35, 6);
    expect(frame.effectiveBodyYaw).toBeCloseTo(0.35, 6); expect(scene.rotation.y).toBeCloseTo(0.35, 6); expect(layer.restSummary.hash).toBe(restHash);
    expect(layer.setDevRootYaw(null)).toBe(true); layer.advanceFrame(1 / 30);
    const next = layer.freezeOrientation(0, 1 / 30, true);
    layer.applyHeadOverlay(0, true, 1 / 30, 1); layer.applyBodyIdle(0, 1 / 30, false, true);
    expect(next.rootYaw).toBeCloseTo(0, 6); expect(scene.rotation.y).toBeCloseTo(0, 6);
  });
});

describe('E0 umbrella grip / Skeleton.base lifecycle', () => {
  it('control: repeating the same grip without recapturing base is idempotent', () => {
    const result = runE0(false);
    expect(result.repeatWithoutCapture).toBeLessThan(MAX_IDENTITY_ERROR);
  });

  it('E0-H1 invariant: scene capture in a held pose leaves REST and grip unchanged', () => {
    const result = runE0(true);
    expect(result.capturedBaseError).toBeLessThan(MAX_IDENTITY_ERROR);
    expect(result.gripDeltaAfterRecapture).toBeLessThan(MAX_IDENTITY_ERROR);
  });

  it('T9.4: non-fit capture (setChibi path) also keeps skeletal REST', () => {
    const { layer, runtime, bones, fingerNames } = makeRig();
    layer.applyPropHold(HOLD_POSE, 'right');
    const first = handSnapshot(bones, fingerNames);
    layer.captureBase(false);
    layer.applyPropHold(HOLD_POSE, 'right');
    expect(baseError(runtime, bones, fingerNames)).toBeLessThan(MAX_IDENTITY_ERROR);
    expect(maxQuaternionDelta(first, bones)).toBeLessThan(MAX_IDENTITY_ERROR);
  });
});

describe('E2 camera refit → captureBaseScale → next grip', () => {
  it('E2-H1 invariant: wide→close→wide refits leave REST and grip unchanged', () => {
    const rounds = runE2();
    expect(rounds).toHaveLength(3);
    for (const round of rounds) {
      expect(Number(round.fitCount)).toBeGreaterThan(0);
      expect(Number(round.baseBefore)).toBeLessThan(MAX_IDENTITY_ERROR);
      expect(Number(round.baseAfter)).toBeLessThan(MAX_IDENTITY_ERROR);
      expect(Number(round.baseStep)).toBeLessThan(MAX_IDENTITY_ERROR);
      expect(Number(round.afterFit)).toBeLessThan(MAX_IDENTITY_ERROR);
      expect(Number(round.afterGrip)).toBeLessThan(MAX_IDENTITY_ERROR);
      expect(Number(round.cumulativeGrip)).toBeLessThan(MAX_IDENTITY_ERROR);
    }
  });
});
