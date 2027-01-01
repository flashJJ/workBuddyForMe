import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createVrmSkeleton } from '../../animation/adapters/vrm-skeleton';
import type { NormalizedBoneRef } from '../../pose/bones';
import { VrmPoseTrace } from '../vrm-pose-trace';

function setup(options: { frameCapacity?: number; eventCapacity?: number } = {}) {
  const node = new THREE.Object3D();
  node.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.2);
  const ref: NormalizedBoneRef = { name: 'rightIndexProximal', node, baseQuat: node.quaternion.clone() };
  const bones = new Map([[ref.name, ref]]);
  const skeleton = createVrmSkeleton(bones);
  skeleton.capture();
  const trace = new VrmPoseTrace({ frameCapacity: 3, eventCapacity: 2, ...options });
  trace.bindBones(bones);
  trace.bindSkeleton(skeleton);
  return { trace, node, skeleton, ref };
}

const META = {
  t: 1,
  dt: 1 / 60,
  behavior: null,
  scriptMotion: null,
  prop: null,
  hand: null,
  camera: { fov: 35, position: { x: 0, y: 1, z: 3 } },
};

interface PoseSnapshot {
  frames: Array<{ t: number; seq: number; prop: string | null }>;
  events: Array<{
    kind: string;
    detail?: {
      fromFit?: boolean;
      before?: { maxBaseRest: number };
      after?: { maxBaseRest: number };
    };
  }>;
  rest: { rightIndexProximal: number[] };
}

describe('VrmPoseTrace ring buffer', () => {
  it('disabled by default: no frames/events and capture still runs', () => {
    const { trace, skeleton } = setup();
    let called = 0;
    trace.captureBase(true, () => { called += 1; skeleton.capture(); });
    trace.sample(META);
    expect(called).toBe(1);
    expect(trace.status()).toMatchObject({ enabled: false, frames: 0, events: 0 });
  });

  it('keeps only the newest frames/events and preserves sequence numbers', () => {
    const { trace } = setup();
    trace.enable();
    for (let i = 0; i < 5; i += 1) trace.sample({ ...META, t: i });
    trace.event('prop:attach-start', { id: 'umbrella' });
    trace.event('prop:detach', { id: 'umbrella' });
    trace.event('prop:attach-mounted', { id: 'umbrella' });

    const data = trace.snapshot() as unknown as PoseSnapshot;
    expect(data.frames).toHaveLength(3);
    expect(data.frames.map((frame) => frame.t)).toEqual([2, 3, 4]);
    expect(data.frames.map((frame) => frame.seq)).toEqual([3, 4, 5]);
    expect(data.events).toHaveLength(2);
    expect(data.events.map((event) => event.kind)).toEqual(['prop:detach', 'prop:attach-mounted']);
    expect(data.rest.rightIndexProximal).toHaveLength(4);
    expect(JSON.parse(JSON.stringify(data))).toBeTruthy();
  });

  it('capture event records base drift and behavior/prop transitions', () => {
    const { trace, skeleton, node } = setup({ eventCapacity: 20 });
    trace.enable();
    node.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 1.2);
    // 测试需要人为制造一次显式 REST 重建；普通 capture 默认拒绝在姿态中覆盖基准。
    trace.captureBase(true, () => skeleton.capture(undefined, { rebuild: true }));
    trace.sample({ ...META, behavior: 'behavior.bow', prop: 'pose.hold-umbrella', hand: 'right' });
    trace.sample({ ...META, behavior: null, prop: null, hand: null });

    const data = trace.snapshot() as unknown as PoseSnapshot;
    const capture = data.events.find((event) => event.kind === 'fit:capture-base');
    expect(capture?.detail?.fromFit).toBe(true);
    expect(capture?.detail?.before?.maxBaseRest).toBeLessThan(1e-6);
    expect(capture?.detail?.after?.maxBaseRest).toBeGreaterThan(0.9);
    expect(data.events.some((event) => event.kind === 'behavior:start')).toBe(true);
    expect(data.events.some((event) => event.kind === 'behavior:stop')).toBe(true);
    expect(data.events.some((event) => event.kind === 'prop:start')).toBe(true);
    expect(data.frames.at(-1)?.prop).toBeNull();
  });
});
