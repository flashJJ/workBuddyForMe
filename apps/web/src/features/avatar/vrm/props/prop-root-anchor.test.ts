import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { VrmPropLayer, type PropAssetLoader } from './vrm-prop-layer';
import { PROPS } from './prop-manifest';
import { VrmController } from '../vrm-controller';

const ROOT_NAME = 'wbfm-prop-root';

function stub() {
  const created: THREE.Object3D[] = [];
  const loader: PropAssetLoader = {
    load: async () => {
      const object = new THREE.Group();
      created.push(object);
      return object;
    },
  };
  const stage = new THREE.Object3D();
  const hand = new THREE.Object3D();
  const middle = new THREE.Object3D();
  hand.add(middle);
  const leftHand = new THREE.Object3D();
  const leftMiddle = new THREE.Object3D();
  leftHand.add(leftMiddle);
  stage.add(hand, leftHand);
  const vrm = {
    scene: stage,
    humanoid: {
      update: () => {},
      getNormalizedBoneNode: () => null,
      getRawBoneNode: (name: string) =>
        name === 'rightHand' ? hand : name === 'rightMiddleProximal' ? middle
          : name === 'leftHand' ? leftHand : name === 'leftMiddleProximal' ? leftMiddle : null,
    },
  } as unknown as VRM;
  return { vrm, stage, loader, created };
}

const rootOf = (stage: THREE.Object3D) => stage.children.find((child) => child.name === ROOT_NAME)!;

describe('v7.7 控制器同帧顺序', () => {
  it('props.syncRoot 在 body/stageMove 与 OrientationFrame 之后读取本帧锚点', () => {
    const events: string[] = [];
    const scene = new THREE.Object3D();
    const pose = {
      behavior: { id: null }, accent: null, reacting: false, raised: false, seated: false,
      scriptMotion: null, previewing: false, stageMove: { moving: false },
      propAnchor: { x: 0.75, y: 0.5, z: 0, yaw: 0.2 }, propScale: 1,
      setLiveliness() {}, resetOverlayBones() {}, rememberFrame() {}, restoreMixerFrame() {},
      captureMixerPose() {}, advanceFrame() { events.push('advance'); }, applySquash() {},
      prepareAttentionTurn() {}, setRoamingActive() {}, freezeOrientation() { events.push('orientation'); }, applyHeadOverlay() {},
      applyInteractionAngles() {}, relaxArms() {}, applyBodyIdle() { scene.position.x = 0.75; events.push('body'); },
      applyStageLimbFidget() {}, applyPropHold() {}, clampHeadComposite() {}, applyMorph() {},
    };
    const props = {
      hold: null,
      syncRoot(anchor: { x: number }) { events.push(`sync:${anchor.x}`); },
      update() {},
    };
    const controller = Object.create(VrmController.prototype) as VrmController;
    Object.assign(controller, {
      disposed: false, clock: { getDelta: () => 1 / 60, elapsedTime: 0 },
      interaction: { tick() {}, currentPhase: 'idle', isLooping: false, overlayAngles: () => ({ yaw: 0, pitch: 0 }) },
      tension: { tick: () => 0 },
      lastPhase: 'idle', mixer: {
        update() {}, tickRotation() {}, usesProceduralPose: true, hasGesture: false,
        idleClipAnimatesArms: false,
      },
      pose, props, face: { checkFlashExpiry() {}, applyExpressionLayer() {}, applyLipSync() {}, applyBlink() {} },
      frames: { beginFrame() {}, allows: () => false, commit() {} },
      handSettle: { update() {} }, ambient: { tick() {} }, poseTrace: { active: false },
      seats: { updateSequence() {} },
      camera: {}, vrm: { update() {} }, tail: { update() {} },
      renderer: { render() {} }, scene,
    });
    controller.update(false, () => 0);
    expect(events).toEqual(['advance', 'orientation', 'body', 'sync:0.75']);
  });
});

describe('v6.18 道具根锚点契约', () => {
  it('propRoot 跟锚点并随角色缩放，落点保持比例', async () => {
    const { vrm, stage, loader, created } = stub();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);
    await expect(layer.show('table')).resolves.toBe(true);
    const object = created[0]!;
    const root = rootOf(stage);

    layer.syncRoot({ x: 2, y: 0.1, z: 1, yaw: Math.PI / 2 }, 0.8);
    expect(root.scale.x).toBeCloseTo(0.8);
    expect(root.position.toArray()).toEqual([2, 0.1, 1]);
    expect(root.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(object.position.x).toBeCloseTo(PROPS.table!.position![0]!);
    expect(object.scale.x).toBeCloseTo(PROPS.table!.scale ?? 1);

    const worldA = object.getWorldPosition(new THREE.Vector3());
    layer.syncRoot({ x: 2, y: 0.1, z: 1, yaw: Math.PI / 2 }, 1.3);
    const worldB = object.getWorldPosition(new THREE.Vector3());
    const local = new THREE.Vector3(...PROPS.table!.position!)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const anchor = new THREE.Vector3(2, 0.1, 1);
    // 落点与尺寸一起随角色缩放：世界偏移 = 创作落点 × sceneScale
    expect(worldA.distanceTo(anchor)).toBeCloseTo(local.length() * 0.8, 5);
    expect(worldB.distanceTo(anchor)).toBeCloseTo(local.length() * 1.3, 5);
    expect(worldB.x).toBeCloseTo(anchor.x + local.x * 1.3, 6);
    expect(worldB.z).toBeCloseTo(anchor.z + local.z * 1.3, 6);
  });

  it('pin 后的座椅不随后续落点同步跳回演员局部坐标', async () => {
    const { vrm, stage, loader } = stub();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);
    await layer.show('chair');
    const prop = layer.seatProp('chair')!;
    prop.object.position.set(0.9, 0, 0.3);
    layer.pinSeat('chair');
    const before = prop.object.getWorldPosition(new THREE.Vector3());
    layer.syncStage([{ id: 'chair', x: -0.4, y: 0, z: -0.2, rotationY: 0.4, scale: 1 }]);
    layer.syncRoot({ x: 2, y: 0, z: 1, yaw: 0.8 }, 1);
    const after = prop.object.getWorldPosition(new THREE.Vector3());
    expect(after.distanceTo(before)).toBeLessThan(1e-6);
  });

  it('场景缩放不作用到手持道具', async () => {
    const { vrm, stage, loader, created } = stub();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);
    await expect(layer.attach('teacup')).resolves.toBe(true);
    layer.syncRoot({ x: 0, y: 0, z: 0, yaw: 0 }, 1.2);
    expect(created[0]?.scale.x).toBe(1);
  });
});
