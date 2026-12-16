import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MOTION_CONTENT, type MotionContent } from '@wbfm/motion';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import { createVrmSkeleton } from '../../animation/adapters/vrm';
import { ROOT_MOTIONS, type RootMotionSampler } from '../../animation/adapters/vrm-root';
import type { BehaviorDefinition } from '../../animation/contracts';
import { armFrameAudit } from '../../animation/arms/solver';
import type { NormalizedBoneRef } from '../../pose/bones';
import { VrmPoseLayer } from '../vrm-pose-layer';
import { VrmPoseTrace } from '../vrm-pose-trace';
import { sampleControllerTrace } from '../pose-trace-wiring';

/**
 * 持物姿态与行为的抢占关系：
 * - 无行为时，prop-hold 会把右臂摆到持物方向；
 * - 行为已摆到右臂时（如托腮/伏案），整臂让给行为，只补手指握型。
 */
function makeRig(content?: MotionContent): {
  layer: VrmPoseLayer;
  scene: THREE.Object3D;
  rightUpperArm: THREE.Object3D;
  indexProximal: THREE.Object3D;
} {
  const scene = new THREE.Object3D();
  scene.rotation.y = Math.PI;
  const bones = new Map<string, NormalizedBoneRef>();
  const nodes = new Map<string, THREE.Object3D>();
  const add = (name: string, parent: string | null, pos: [number, number, number]) => {
    const node = new THREE.Object3D();
    node.position.set(...pos);
    (parent ? nodes.get(parent)! : scene).add(node);
    nodes.set(name, node);
    bones.set(name, { name, node, baseQuat: node.quaternion.clone() });
  };
  add('spine', null, [0, 0.95, 0]);
  add('neck', 'spine', [0, 0.3, 0]);
  add('head', 'neck', [0, 0.1, 0]);
  add('rightShoulder', 'spine', [-0.05, 0.2, 0]);
  add('rightUpperArm', 'rightShoulder', [-0.12, 0, 0]);
  add('rightLowerArm', 'rightUpperArm', [-0.26, 0, 0]);
  add('rightHand', 'rightLowerArm', [-0.25, 0, 0]);
  add('rightIndexProximal', 'rightHand', [-0.02, 0, 0]);
  add('rightIndexIntermediate', 'rightIndexProximal', [-0.02, 0, 0]);

  const skeleton = createVrmSkeleton(bones);
  skeleton.capture();
  const layer = new VrmPoseLayer({ scene, lookAt: null } as unknown as VRM, bones, content);
  layer.captureBase();
  return {
    layer,
    scene,
    rightUpperArm: nodes.get('rightUpperArm')!,
    indexProximal: nodes.get('rightIndexProximal')!,
  };
}

function tick(layer: VrmPoseLayer, frames: number): void {
  for (let i = 0; i < frames; i += 1) {
    layer.resetOverlayBones();
    layer.captureMixerPose();
    layer.applyHeadOverlay(i / 30, true, 1 / 30, 1);
  }
}

describe('VrmPoseLayer 同帧 OrientationFrame（v7.7 TR-1.6）', () => {
  it('本帧 root.yaw 同时进入 frameYaw 与 scene.rotation.y，不落后一帧', () => {
    const rootId = 'test.frame-yaw';
    const previous = ROOT_MOTIONS[rootId];
    const sampler: RootMotionSampler = (out) => { out.yaw = 0.4; };
    (ROOT_MOTIONS as Record<string, RootMotionSampler>)[rootId] = sampler;
    const behavior: BehaviorDefinition = {
      id: 'test.frame-yaw-behavior', priority: 3, interrupt: 'all',
      loop: { tracks: [
        { kind: 'root', motion: rootId },
        { kind: 'pose', pose: 'pose.arms-hang', mask: { include: ['leftArm', 'rightArm'] } },
      ] },
    };
    const content: MotionContent = {
      ...DEFAULT_MOTION_CONTENT,
      behaviors: [...DEFAULT_MOTION_CONTENT.behaviors, behavior],
    };
    try {
      const { layer, scene } = makeRig(content);
      layer.captureBase();
      layer.setSleeping(true); // 固定 sway=0，隔离 turn/SceneFacing 对 root.yaw 的贡献
      layer.playBehaviorNow(behavior.id);
      layer.resetOverlayBones();
      layer.captureMixerPose();
      layer.advanceFrame(1 / 30);
      const frozen = layer.freezeOrientation(0, 1 / 30, true);
      expect(armFrameAudit((layer as unknown as { normBones: Map<string, NormalizedBoneRef> }).normBones)).toBeUndefined();
      layer.applyHeadOverlay(0, true, 1 / 30, 1);
      const anim = (layer as unknown as { anim: { root: { yaw: number }; frameYaw: number; snapshot: { elapsedMs: number } } }).anim;
      const rootYaw = anim.root.yaw;
      const elapsed = anim.snapshot.elapsedMs;
      expect(rootYaw).toBeGreaterThan(0);
      layer.applyBodyIdle(0, 1 / 30, false, true);
      expect(anim.snapshot.elapsedMs).toBe(elapsed);
      expect(layer.orientationFrame?.frameId).toBe(frozen.frameId);
      expect(scene.rotation.y).toBeCloseTo(frozen.effectiveBodyYaw, 6);
      expect(anim.frameYaw).toBeCloseTo(rootYaw, 6);
      expect(scene.rotation.y).toBeCloseTo(Math.PI + rootYaw, 6);
      expect(layer.orientationFrame?.rootYaw).toBeCloseTo(rootYaw, 6);
      expect(layer.orientationFrame?.delta).toBeCloseTo(rootYaw, 6);
      const arm = armFrameAudit((layer as unknown as { normBones: Map<string, NormalizedBoneRef> }).normBones);
      expect(arm?.frameId).toBe(frozen.frameId);
      expect(arm?.yaw).toBeCloseTo(frozen.delta, 6);
      const trace = new VrmPoseTrace();
      layer.attachPoseTrace(trace);
      trace.enable();
      sampleControllerTrace(trace, layer, { fov: 30, position: { x: 0, y: 1, z: 4 } } as never, { t: 0, dt: 1 / 30, propHold: null });
      const frames = trace.snapshot().frames as Array<{ orientation: { frameId: number; delta: number }; sceneRotationY: number }>;
      expect(frames.at(-1)?.orientation.frameId).toBe(frozen.frameId);
      expect(frames.at(-1)?.orientation.delta).toBeCloseTo(frozen.delta, 6);
      expect(frames.at(-1)?.sceneRotationY).toBeCloseTo(scene.rotation.y, 6);
      for (let i = 1; i <= 100; i += 1) {
        layer.playBehaviorNow(behavior.id);
        layer.resetOverlayBones();
        layer.captureMixerPose();
        layer.advanceFrame(1 / 30);
        const next = layer.freezeOrientation(i / 30, 1 / 30, true);
        layer.applyHeadOverlay(i / 30, true, 1 / 30, 1);
        layer.applyBodyIdle(i / 30, 1 / 30, false, true);
        expect(next.frameId).toBe(frozen.frameId + i);
        expect(anim.snapshot.elapsedMs).toBeCloseTo(1000 / 30, 5);
        expect(scene.rotation.y).toBeCloseTo(Math.PI + next.rootYaw, 6);
      }
    } finally {
      const roots = ROOT_MOTIONS as Record<string, RootMotionSampler | undefined>;
      if (previous) roots[rootId] = previous;
      else delete roots[rootId];
    }
  });
});

describe('VrmPoseLayer 父节点旋转判伪（v7.7 TR-1.4）', () => {
  it('无父节点时 parentWorldYaw=null；旋转父节点只被记录，不改变 scene.rotation.y 与 REST', () => {
    const bare = makeRig(); bare.layer.captureBase(); bare.layer.advanceFrame(1 / 30);
    expect(bare.layer.freezeOrientation(0, 1 / 30, true).parentWorldYaw).toBeNull();
    const { layer, scene } = makeRig();
    const parent = new THREE.Object3D(); parent.rotation.y = 0.35; parent.add(scene); parent.updateMatrixWorld(true);
    layer.captureBase(true); layer.setSleeping(true);
    const restBefore = layer.restSummary.hash;
    layer.advanceFrame(1 / 30);
    const frame = layer.freezeOrientation(0, 1 / 30, true);
    layer.applyHeadOverlay(0, true, 1 / 30, 1); layer.applyBodyIdle(0, 1 / 30, false, true);
    expect(frame.parentWorldYaw).toBeCloseTo(0.35, 6);
    expect(frame.effectiveBodyYaw).toBeCloseTo(Math.PI + frame.delta, 6);
    expect(scene.rotation.y).toBeCloseTo(frame.effectiveBodyYaw, 6);
    expect(layer.restSummary.hash).toBe(restBefore);
    const worldQ = scene.getWorldQuaternion(new THREE.Quaternion());
    const expected = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.35 + frame.effectiveBodyYaw, 0));
    expect(worldQ.angleTo(expected)).toBeLessThan(1e-5);
  });
});

describe('VrmPoseLayer pet attention（v7.7 TR-4.1/4.6）', () => {
  const now = 1_700_000_000_000;
  function target(yaw: number, generation = 1): AttentionTarget {
    return {
      kind: 'yaw', source: 'debug', attentionId: `attention-${generation}`, generation,
      yaw, observedAt: now, expiresAt: now + 3_600_000,
    };
  }

  it('侧后目标驱动 TurnState/OrientationFrame，movement 不推断 away，手臂同 frame', () => {
    const { layer, scene } = makeRig();
    layer.captureBase();
    expect(layer.setAttentionTarget(target(2.4))).toBe(true);
    for (let i = 0; i < 180; i += 1) {
      layer.advanceFrame(1 / 30);
      layer.prepareAttentionTurn({ now: now + i * 33, dt: 1 / 30, movementYaw: 1.2 });
      const frame = layer.freezeOrientation(i / 30, 1 / 30, true);
      layer.applyHeadOverlay(i / 30, true, 1 / 30, 1);
      layer.relaxArms(1, i / 30);
      layer.applyBodyIdle(i / 30, 1 / 30, false, true);
      expect(frame.attentionYaw).toBe(2.4);
      expect(frame.movementYaw).toBe(1.2);
    }
    const frame = layer.orientationFrame!;
    expect(frame.turnYaw).toBeCloseTo(2.4, 1);
    expect(scene.rotation.y).toBeCloseTo(Math.PI + frame.delta, 6);
    expect(layer.attentionDecision?.explicitFaceAway).toBe(false);
    expect(layer.attentionDecision?.movementYaw).toBe(1.2);
    const arm = armFrameAudit((layer as unknown as { normBones: Map<string, NormalizedBoneRef> }).normBones);
    expect(arm?.frameId).toBe(frame.frameId);
    expect(arm?.yaw).toBeCloseTo(frame.delta, 6);
    const bone = layer.boneDebug;
    expect(bone?.head?.quat.every(Number.isFinite)).toBe(true);
    expect(bone?.chain).not.toBeNull();
  });

  it('100 次目标切换只执行一个 TurnState 目标，scene 与 frame 不累积额外圈数', () => {
    const { layer, scene } = makeRig();
    layer.captureBase();
    for (let generation = 1; generation <= 100; generation += 1) {
      const yaw = (generation % 8) * Math.PI / 4 - Math.PI;
      expect(layer.setAttentionTarget(target(yaw, generation))).toBe(true);
      for (let i = 0; i < 8; i += 1) {
        layer.advanceFrame(1 / 30);
        layer.prepareAttentionTurn({ now: now + generation * 1000 + i * 33, dt: 1 / 30 });
        const frame = layer.freezeOrientation(i / 30, 1 / 30, true);
        layer.applyHeadOverlay(i / 30, true, 1 / 30, 1);
        layer.applyBodyIdle(i / 30, 1 / 30, false, true);
        expect(scene.rotation.y).toBeCloseTo(Math.PI + frame.delta, 6);
        expect(Math.abs(frame.turnYaw)).toBeLessThanOrEqual(Math.PI + 1e-6);
      }
    }
  });

  it('TTL 过期后释放并可关闭 attention；旧目标不继续驱动，disable 恢复旧 away 通道', () => {
    const { layer } = makeRig();
    layer.captureBase();
    layer.setAttentionTarget(target(1.8));
    layer.advanceFrame(1 / 30);
    layer.prepareAttentionTurn({ now, dt: 1 / 30 });
    expect(layer.attentionDecision?.attentionId).not.toBeNull();
    layer.advanceFrame(1 / 30);
    layer.prepareAttentionTurn({ now: now + 3_600_001, dt: 1 / 30 });
    expect(layer.attentionDecision?.attentionId).toBeNull();
    layer.clearAttention();
    layer.setFaceAway(true);
    expect(layer.attentionDecision).toBeNull();
    layer.advanceFrame(1 / 30);
    layer.freezeOrientation(0, 1 / 30, true);
    expect(layer.orientationFrame?.turnYaw).toBeGreaterThan(0);
  });

  it('away=false 后不读 TurnState 旧 away；disable 后也不恢复陈旧静音', () => {
    const { layer } = makeRig();
    layer.captureBase();
    layer.setFaceAway(true); // 先在旧通道留下 true，再启用 attention 验证不会读旧值
    layer.setAttentionTarget(target(0.4));
    const skeleton = (layer as unknown as { anim: { skeleton: { baseOf(name: string): { x: number; y: number; z: number; w: number } | undefined } } }).anim.skeleton;
    const before = skeleton.baseOf('head')!;
    const restBefore = new THREE.Quaternion(before.x, before.y, before.z, before.w);
    layer.captureBase(true);
    const after = skeleton.baseOf('head')!;
    expect(new THREE.Quaternion(after.x, after.y, after.z, after.w).angleTo(restBefore)).toBeLessThan(1e-6);
    layer.setFaceAway(true);
    layer.setFaceAway(false);
    layer.advanceFrame(1 / 30);
    layer.prepareAttentionTurn({ now, dt: 1 / 30 });
    layer.freezeOrientation(0, 1 / 30, true);
    expect((layer as unknown as { turn: { away: boolean } }).turn.away).toBe(true);
    expect(layer.attentionDecision?.explicitFaceAway).toBe(false);
    expect(layer.attentionDecision?.gazeWeight).toBe(1);
    expect(layer.orientationFrame).not.toBeNull();
    layer.applyHeadOverlay(0, true, 1 / 30, 1);
    layer.clearAttention();
    expect(layer.attentionDecision).toBeNull();
    layer.advanceFrame(1 / 30);
    layer.freezeOrientation(0, 1 / 30, true);
    layer.applyHeadOverlay(0, true, 1 / 30, 1);
    expect((layer as unknown as { faceAway: boolean }).faceAway).toBe(false);
  });

  it('显式 away 独立于 attention/movement：目标仍记录，但决策静音且 away=true', () => {
    const { layer } = makeRig();
    layer.captureBase();
    layer.setAttentionTarget(target(0.4));
    layer.setFaceAway(true);
    layer.advanceFrame(1 / 30);
    layer.prepareAttentionTurn({ now, dt: 1 / 30, movementYaw: 1.5 });
    const frame = layer.freezeOrientation(0, 1 / 30, true);
    layer.applyHeadOverlay(0, true, 1 / 30, 1);
    expect(layer.attentionDecision?.explicitFaceAway).toBe(true);
    expect(layer.attentionDecision?.gazeWeight).toBe(0);
    expect(layer.attentionDecision?.movementYaw).toBe(1.5);
    expect(frame.attentionYaw).toBe(Math.PI);
    expect(frame.movementYaw).toBe(1.5);
  });
});

describe('VrmPoseLayer.applyPropHold 与行为共存', () => {
  it('无行为时整臂摆到持物方向', () => {
    const { layer, rightUpperArm } = makeRig();
    const before = rightUpperArm.quaternion.clone();
    layer.applyPropHold('pose.prop-hold');
    expect(rightUpperArm.quaternion.angleTo(before)).toBeGreaterThan(0.1);
  });

  it('行为接管右臂时保留行为姿势，只补手指握型', () => {
    const { layer, rightUpperArm, indexProximal } = makeRig();
    layer.playBehavior('behavior.chin-rest');
    tick(layer, 40);

    const armBefore = rightUpperArm.quaternion.clone();
    layer.applyPropHold('pose.prop-hold');

    expect(rightUpperArm.quaternion.angleTo(armBefore)).toBeLessThan(1e-6);
    expect(Math.abs(indexProximal.quaternion.z)).toBeGreaterThan(0.1);
  });
});
