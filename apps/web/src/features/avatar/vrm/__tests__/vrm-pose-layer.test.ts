import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { describe, expect, it } from 'vitest';
import { VrmPoseLayer, type NormalizedBoneRef } from '../vrm-pose-layer';

/** 只用到 scene 的最小 VRM 替身（构造函数只读 scene.scale 与 lookAt） */
function makeVrm(baseRotationY = Math.PI): { vrm: VRM; scene: THREE.Object3D } {
  const scene = new THREE.Object3D();
  scene.rotation.y = baseRotationY;
  scene.position.y = 0.5;
  return { vrm: { scene, lookAt: null } as unknown as VRM, scene };
}

describe('VrmPoseLayer.applyNeckPitch', () => {
  /** 最小 spine → neck → head 链；scene.rotation.y 模拟 VRM0（π）/ VRM1（0） */
  function makeBones(baseRotationY: number): {
    vrm: VRM;
    neck: THREE.Object3D;
    bones: Map<string, NormalizedBoneRef>;
  } {
    const scene = new THREE.Object3D();
    scene.rotation.y = baseRotationY;
    const spine = new THREE.Object3D();
    const neck = new THREE.Object3D();
    const head = new THREE.Object3D();
    scene.add(spine);
    spine.add(neck);
    neck.add(head);
    const bones = new Map<string, NormalizedBoneRef>([
      ['spine', { name: 'spine', node: spine, baseQuat: spine.quaternion.clone() }],
      ['neck', { name: 'neck', node: neck, baseQuat: neck.quaternion.clone() }],
      ['head', { name: 'head', node: head, baseQuat: head.quaternion.clone() }],
    ]);
    return { vrm: { scene, lookAt: null } as unknown as VRM, neck, bones };
  }

  it('VRM0（rotateVRM0 后）颈部下压为负向，与头部俯仰符号一致', () => {
    const { vrm, neck, bones } = makeBones(Math.PI);
    const layer = new VrmPoseLayer(vrm, bones);
    layer.applyHeadOverlay(0, true, 1 / 60, 1);
    expect(neck.quaternion.x).toBeLessThan(0);
  });

  it('VRM1 颈部下压为正向', () => {
    const { vrm, neck, bones } = makeBones(0);
    const layer = new VrmPoseLayer(vrm, bones);
    layer.applyHeadOverlay(0, true, 1 / 60, 1);
    expect(neck.quaternion.x).toBeGreaterThan(0);
  });
});

describe('VrmPoseLayer raised pose', () => {
  function makeRaisedSkeleton(): {
    vrm: VRM;
    scene: THREE.Object3D;
    bones: Map<string, NormalizedBoneRef>;
    upperArm: THREE.Object3D;
  } {
    const scene = new THREE.Object3D();
    scene.rotation.y = Math.PI;
    scene.position.y = 0.5;
    const spine = new THREE.Object3D();
    const neck = new THREE.Object3D();
    const head = new THREE.Object3D();
    scene.add(spine);
    spine.add(neck);
    neck.add(head);
    const shoulder = new THREE.Object3D();
    spine.add(shoulder);
    const upperArm = new THREE.Object3D();
    upperArm.position.set(0.2, 0, 0);
    const lowerArm = new THREE.Object3D();
    lowerArm.position.set(0.2, 0, 0);
    const hand = new THREE.Object3D();
    hand.position.set(0.2, 0, 0);
    shoulder.add(upperArm);
    upperArm.add(lowerArm);
    lowerArm.add(hand);
    const bones = new Map<string, NormalizedBoneRef>();
    for (const [name, node] of [
      ['spine', spine],
      ['neck', neck],
      ['head', head],
      ['leftUpperArm', upperArm],
      ['leftLowerArm', lowerArm],
      ['leftHand', hand],
    ] as const) {
      bones.set(name, { name, node, baseQuat: node.quaternion.clone() });
    }
    return { vrm: { scene, lookAt: null } as unknown as VRM, scene, bones, upperArm };
  }

  it('提起后手臂离开基准并整体上提，放下后回弹', () => {
    const { vrm, scene, bones, upperArm } = makeRaisedSkeleton();
    const layer = new VrmPoseLayer(vrm, bones);
    layer.captureBase();
    const armBase = upperArm.quaternion.clone();

    layer.setRaised(true);
    expect(layer.raised).toBe(true);
    for (let i = 0; i < 60; i += 1) {
      layer.resetOverlayBones();
      layer.captureMixerPose();
      layer.applyHeadOverlay(i / 30, true, 1 / 30, 1);
      layer.applyBodyIdle(i / 30, 1 / 30, false, true);
    }
    expect(upperArm.quaternion.angleTo(armBase)).toBeGreaterThan(0.1);
    expect(scene.position.y).toBeGreaterThan(0.53);

    layer.setRaised(false);
    for (let i = 0; i < 150; i += 1) {
      layer.resetOverlayBones();
      layer.captureMixerPose();
      layer.applyHeadOverlay(i / 30, true, 1 / 30, 1);
      layer.applyBodyIdle(i / 30, 1 / 30, false, true);
    }
    expect(layer.raised).toBe(false);
    expect(upperArm.quaternion.angleTo(armBase)).toBeLessThan(0.02);
    expect(Math.abs(scene.position.y - 0.5)).toBeLessThan(0.04);
  });
});

describe('VrmPoseLayer 行为视线（T2.4）', () => {
  function makeHeadSkeleton(): {
    vrm: VRM;
    bones: Map<string, NormalizedBoneRef>;
    head: THREE.Object3D;
  } {
    const scene = new THREE.Object3D();
    scene.rotation.y = Math.PI;
    const spine = new THREE.Object3D();
    const neck = new THREE.Object3D();
    const head = new THREE.Object3D();
    scene.add(spine);
    spine.add(neck);
    neck.add(head);
    const bones = new Map<string, NormalizedBoneRef>([
      ['spine', { name: 'spine', node: spine, baseQuat: spine.quaternion.clone() }],
      ['neck', { name: 'neck', node: neck, baseQuat: neck.quaternion.clone() }],
      ['head', { name: 'head', node: head, baseQuat: head.quaternion.clone() }],
    ]);
    return { vrm: { scene, lookAt: null } as unknown as VRM, bones, head };
  }

  /** 用不吃 wiggle 的 clip 分支，保证头部只有行为视线贡献 */
  function tick(layer: VrmPoseLayer, frames: number): void {
    for (let i = 0; i < frames; i += 1) {
      layer.resetOverlayBones();
      layer.captureMixerPose();
      layer.applyHeadOverlay(i / 30, false, 1 / 30, 1);
    }
  }

  it('背对静默时，行为 look 仍驱动头部转向', () => {
    const { vrm, bones, head } = makeHeadSkeleton();
    const layer = new VrmPoseLayer(vrm, bones);
    layer.captureBase();
    layer.setFaceAway(true); // 常规 gaze 与环境漂移已被静默
    layer.playBehavior('behavior.face-away');
    tick(layer, 90);

    expect(Math.abs(head.quaternion.y)).toBeGreaterThan(0.1);
  });

  it('停止行为后头部回正', () => {
    const { vrm, bones, head } = makeHeadSkeleton();
    const layer = new VrmPoseLayer(vrm, bones);
    layer.captureBase();
    layer.setFaceAway(true);
    layer.playBehavior('behavior.face-away');
    tick(layer, 60);
    layer.stopBehavior();
    tick(layer, 90);

    expect(Math.abs(head.quaternion.y)).toBeLessThan(0.02);
  });

  it('睡眠优先级高于行为 look', () => {
    const { vrm, bones, head } = makeHeadSkeleton();
    const layer = new VrmPoseLayer(vrm, bones);
    layer.captureBase();
    layer.setSleeping(true);
    layer.playBehavior('behavior.face-away');
    tick(layer, 90);

    expect(Math.abs(head.quaternion.y)).toBeLessThan(0.02);
  });

  it('无 lookAt 走 head-only；无骨骼 expression-only 不写不存在的骨骼', () => {
    const { vrm, bones, head } = makeHeadSkeleton();
    const layer = new VrmPoseLayer(vrm, bones);
    layer.captureBase(); layer.setFaceAway(true); layer.playBehavior('behavior.face-away');
    tick(layer, 90);
    expect(vrm.lookAt).toBeNull();
    expect(Math.abs(head.quaternion.y)).toBeGreaterThan(0.1);
    const expressionOnly = makeVrm();
    const faceLayer = new VrmPoseLayer(expressionOnly.vrm, new Map());
    faceLayer.captureBase();
    expect(() => {
      for (let frame = 0; frame < 10; frame += 1) {
        faceLayer.resetOverlayBones(); faceLayer.captureMixerPose();
        faceLayer.applyHeadOverlay(frame / 10, false, 1 / 30, 1);
      }
    }).not.toThrow();
  });
});

describe('VrmPoseLayer.applyBodyIdle', () => {
  it('身体微摆叠加在基准朝向上，不覆盖 VRM0 的 180°（rotateVRM0）', () => {
    const { vrm, scene } = makeVrm();
    const layer = new VrmPoseLayer(vrm, new Map());
    layer.captureBase();

    layer.applyBodyIdle(1, 0.016, false, false);
    expect(Math.abs(scene.rotation.y - Math.PI)).toBeLessThanOrEqual(0.02);
    // 呼吸只写骨骼，root Y 必须稳定在基准，不再上下漂浮
    expect(scene.position.y).toBe(0.5);

    layer.applyBodyIdle(2, 0.016, false, true);
    expect(Math.abs(scene.rotation.y - Math.PI)).toBeLessThanOrEqual(0.02);
  });

  it('连续呼吸和说话不改变 root Y，剧本 root.y 仍保留', () => {
    const { vrm, scene } = makeVrm();
    const layer = new VrmPoseLayer(vrm, new Map());
    layer.captureBase();
    for (let i = 0; i < 180; i += 1) {
      layer.applyBodyIdle(i / 30, 1 / 30, false, true, i % 2 === 0);
      expect(scene.position.y).toBe(0.5);
    }
    (layer as unknown as { anim: { root: { y: number } } }).anim.root.y = 0.04;
    layer.applyBodyIdle(6, 1 / 30, false, false);
    expect(scene.position.y).toBeCloseTo(0.54, 6);
  });

  it('v6.18：伏案行为期间强制转身只保留小幅侧身', () => {
    const { vrm, scene } = makeVrm();
    const layer = new VrmPoseLayer(vrm, new Map());
    layer.captureBase();
    expect(layer.playBehavior('behavior.work-focus')).toBe(true);
    layer.setFacing(Math.PI);
    for (let i = 0; i < 180; i += 1) layer.applyBodyIdle(i / 30, 1 / 30, false, false);
    expect(Math.abs(scene.rotation.y - Math.PI)).toBeLessThanOrEqual(0.7);
  });

  it('首帧微摆后 captureBase 不会把基准朝向改写成摆动值', () => {
    const { vrm, scene } = makeVrm();
    const layer = new VrmPoseLayer(vrm, new Map());
    // 模拟「animate 先跑了一帧、fit/captureBase 后到」的真实时序
    layer.applyBodyIdle(1, 0.016, false, false);
    layer.captureBase();
    layer.applyBodyIdle(2, 0.016, false, false);
    expect(Math.abs(scene.rotation.y - Math.PI)).toBeLessThanOrEqual(0.02);
  });

  it('VRM1（基准 0）同样只做小幅摆动', () => {
    const { vrm, scene } = makeVrm(0);
    const layer = new VrmPoseLayer(vrm, new Map());
    layer.captureBase();
    layer.applyBodyIdle(3, 0.016, false, false);
    expect(Math.abs(scene.rotation.y)).toBeLessThanOrEqual(0.02);
  });

  it('睡眠时不再改写朝向', () => {
    const { vrm, scene } = makeVrm();
    const layer = new VrmPoseLayer(vrm, new Map());
    layer.captureBase();
    layer.setSleeping(true);
    layer.applyBodyIdle(4, 0.016, false, false);
    expect(scene.rotation.y).toBe(Math.PI);
  });

  it('v6.0 M2：走位在基准 x 上平滑偏移，结束后停在目标', () => {
    const { vrm, scene } = makeVrm();
    const layer = new VrmPoseLayer(vrm, new Map());
    layer.captureBase();
    layer.stageMove.moveTo({ x: 1.2, z: 0 }, 1000);
    for (let i = 0; i < 30; i += 1) layer.applyBodyIdle(1 + i / 30, 1 / 30, false, false);
    expect(scene.position.x).toBeCloseTo(1.2, 2);
    expect(layer.stageMove.point.x).toBeCloseTo(1.2, 2);

    layer.stageMove.stop();
    layer.applyBodyIdle(3, 1 / 30, false, false);
    expect(scene.position.x).toBeCloseTo(1.2, 2);
  });

  it('背对转到基准 + π，转回后回到基准', () => {
    const { vrm, scene } = makeVrm();
    const layer = new VrmPoseLayer(vrm, new Map());
    layer.captureBase();

    layer.setFaceAway(true);
    for (let i = 0; i < 120; i += 1) layer.applyBodyIdle(1, 1 / 30, false, false);
    expect(Math.abs(scene.rotation.y - Math.PI * 2)).toBeLessThan(0.02);

    layer.setFaceAway(false);
    for (let i = 0; i < 120; i += 1) layer.applyBodyIdle(2, 1 / 30, false, false);
    expect(Math.abs(scene.rotation.y - Math.PI)).toBeLessThan(0.02);
  });
});
