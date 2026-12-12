import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { describe, expect, it } from 'vitest';
import { VrmAnimationRuntime, createVrmSkeleton } from '../adapters/vrm';
import { rigFrameOf } from '../adapters/vrm-skeleton';
import type { BoneQuat } from '../contracts';
import type { NormalizedBoneRef } from '../../pose/bones';

function ref(name: string, node: THREE.Object3D): NormalizedBoneRef {
  return { name, node, baseQuat: node.quaternion.clone() };
}

/** 最小手臂链：肩 → 上臂 → 前臂 → 手，骨骼朝 +X，便于世界空间垂臂求解 */
function makeRig(): { bones: Map<string, NormalizedBoneRef>; upperArm: THREE.Object3D; head: THREE.Object3D } {
  const spine = new THREE.Object3D();
  const neck = new THREE.Object3D();
  const head = new THREE.Object3D();
  const shoulder = new THREE.Object3D();
  const upperArm = new THREE.Object3D();
  const lowerArm = new THREE.Object3D();
  const hand = new THREE.Object3D();
  spine.add(neck);
  neck.add(head);
  spine.add(shoulder);
  shoulder.add(upperArm);
  upperArm.position.set(0.2, 0, 0);
  upperArm.add(lowerArm);
  lowerArm.position.set(0.2, 0, 0);
  lowerArm.add(hand);
  hand.position.set(0.2, 0, 0);
  const bones = new Map<string, NormalizedBoneRef>([
    ['spine', ref('spine', spine)],
    ['neck', ref('neck', neck)],
    ['head', ref('head', head)],
    ['leftUpperArm', ref('leftUpperArm', upperArm)],
    ['leftLowerArm', ref('leftLowerArm', lowerArm)],
    ['leftHand', ref('leftHand', hand)],
  ]);
  return { bones, upperArm, head };
}

describe('createVrmSkeleton', () => {
  it('读写 three 骨骼四元数', () => {
    const node = new THREE.Object3D();
    const skeleton = createVrmSkeleton(new Map([['head', ref('head', node)]]));
    const quat: BoneQuat = { x: 0, y: 0.1, z: 0, w: 0.995 };
    expect(skeleton.write('head', quat)).toBe(true);
    const out: BoneQuat = { x: 0, y: 0, z: 0, w: 1 };
    expect(skeleton.read('head', out)).toBe(true);
    expect(out.y).toBeCloseTo(0.1, 6);
    expect(node.quaternion.y).toBeCloseTo(0.1, 6);
  });
});

describe('rigFrameOf handRig', () => {
  it('只按明确 metaVersion 启用 VRM1 手指轴，躯干仍保留未知 meta 标定', () => {
    const v1 = { meta: { metaVersion: '1' } } as unknown as VRM;
    const unknown = { meta: undefined } as unknown as VRM;
    expect(rigFrameOf(v1, -1)).toMatchObject({ x: 1, z: 1, handRig: 'vrm1' });
    expect(rigFrameOf(unknown, 1)).toMatchObject({ x: 1, z: 1, handRig: 'vrm0' });
    const runtime = new VrmAnimationRuntime(new Map(), undefined, rigFrameOf(v1, -1));
    expect(runtime.handRig).toBe('vrm1');
    expect(new VrmAnimationRuntime(new Map()).handRig).toBe('vrm0');
  });
});

describe('VrmAnimationRuntime', () => {
  it('applyPose additive=false 每帧从绑定姿态重算，重复调用不累加', () => {
    const { bones, head } = makeRig();
    const runtime = new VrmAnimationRuntime(bones);
    runtime.captureBase();
    runtime.applyPose('pose.head-down', 1, 0, false);
    const first = head.quaternion.clone();
    runtime.applyPose('pose.head-down', 1, 0, false);
    expect(head.quaternion.angleTo(first)).toBeCloseTo(0, 5);
    // 默认 additive 仍叠加在当前姿态上
    runtime.applyPose('pose.head-down', 1, 0);
    expect(head.quaternion.angleTo(first)).toBeGreaterThan(0.01);
  });

  it('行为姿势按阶段合成到骨架（idle → 垂臂）', () => {
    const { bones, upperArm } = makeRig();
    const runtime = new VrmAnimationRuntime(bones);
    runtime.captureBase();
    runtime.captureFrame();
    const base = upperArm.quaternion.clone();

    expect(runtime.play('behavior.idle')).toBe(true);
    expect(runtime.snapshot.phase).toBe('loop');
    runtime.update(300);
    expect(runtime.snapshot.id).toBe('behavior.idle');
    expect(upperArm.quaternion.angleTo(base)).toBeGreaterThan(0.05);
  });

  it('停止后写回帧快照，不残留姿势', () => {
    const { bones, upperArm } = makeRig();
    const runtime = new VrmAnimationRuntime(bones);
    runtime.captureBase();
    runtime.captureFrame();
    const base = upperArm.quaternion.clone();

    runtime.play('behavior.idle');
    runtime.update(300);
    expect(upperArm.quaternion.angleTo(base)).toBeGreaterThan(0.05);

    runtime.stop();
    runtime.update(200);
    expect(runtime.active).toBe(false);
    expect(upperArm.quaternion.angleTo(base)).toBeLessThan(1e-6);
  });

  it('mixer 前恢复上一帧快照，静止轨道跳过重写也不会保留叠加污染', () => {
    const { bones, head, upperArm } = makeRig();
    head.name = 'ConstantHead';
    const runtime = new VrmAnimationRuntime(bones);
    runtime.captureBase();
    const clip = new THREE.AnimationClip('constant-head', 1, [
      new THREE.QuaternionKeyframeTrack(`${head.name}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]);
    const mixer = new THREE.AnimationMixer(head);
    mixer.clipAction(clip).play();
    mixer.update(0);
    runtime.captureFrame();
    head.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.4);
    mixer.update(1 / 60);
    expect(head.quaternion.z).toBeGreaterThan(0.1); // 恒定轨道确实跳过 setValue，留下叠加值
    runtime.restoreMixerFrame();
    mixer.update(1 / 60);
    runtime.captureFrame(); // 正常帧边界：先记录干净 mixer，再允许行为合成覆盖 frame
    runtime.skeleton.overrideFrame([['head', { x: 0, y: 0, z: 0.6, w: 0.8 }]]);
    head.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.8);
    runtime.restoreMixerFrame(); // 交叉淡化的 frame 与最终行为姿态都不能污染纯 mixer 快照
    mixer.update(1 / 60);
    expect(head.quaternion.x).toBeCloseTo(0, 6);
    expect(head.quaternion.z).toBeCloseTo(0, 6);
    expect(head.quaternion.w).toBeCloseTo(1, 6);

    runtime.captureFrame();
    expect(runtime.play('behavior.idle')).toBe(true);
    runtime.update(300);
    runtime.stop();
    runtime.restoreMixerFrame(); mixer.update(1 / 60); // 下一帧先恢复并推进 clip
    upperArm.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.2);
    const mixerArm = upperArm.quaternion.clone();
    runtime.captureFrame(); // composedBones 非空：随后 reset 到 REST，不能覆盖 mixer 快照
    expect(upperArm.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
    upperArm.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.7);
    runtime.restoreMixerFrame();
    expect(upperArm.quaternion.angleTo(mixerArm)).toBeLessThan(1e-6);
  });

  it('dt = 0 冻结行为时钟', () => {
    const runtime = new VrmAnimationRuntime(makeRig().bones);
    runtime.captureBase();
    runtime.play('behavior.idle');
    runtime.update(100);
    const elapsed = runtime.snapshot.elapsedMs;
    runtime.update(0);
    expect(runtime.snapshot.elapsedMs).toBe(elapsed);
  });

  it('lifted 行为输出 root 位移，结束后归零', () => {
    const runtime = new VrmAnimationRuntime(makeRig().bones);
    runtime.captureBase();
    runtime.captureFrame();

    expect(runtime.play('behavior.lifted')).toBe(true);
    runtime.update(400);
    expect(runtime.snapshot.id).toBe('behavior.lifted');
    expect(runtime.root.y).toBeGreaterThan(0.05);

    runtime.stop();
    runtime.update(400);
    expect(runtime.active).toBe(false);
    expect(runtime.root.y).toBe(0);
  });
});
