import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { describe, expect, it, vi } from 'vitest';
import { createVrmSkeleton } from '../../../animation/adapters/vrm';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { updateVrmFrame } from '../../runtime/vrm-frame-runtime';
import { VrmFrameLedger } from '../../overlay/vrm-frame-ledger';
import { VrmPoseLayer } from '../../vrm-pose-layer';

const MAX = 1e-6;

function makeRig() {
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
  for (const side of ['left', 'right'] as const) {
    const dir = side === 'left' ? 1 : -1;
    add(`${side}Shoulder`, 'spine', [dir * 0.05, 0.2, 0]);
    add(`${side}UpperArm`, `${side}Shoulder`, [dir * 0.12, 0, 0]);
    add(`${side}LowerArm`, `${side}UpperArm`, [dir * 0.26, 0, 0]);
    add(`${side}Hand`, `${side}LowerArm`, [dir * 0.25, 0, 0]);
    add(`${side}IndexProximal`, `${side}Hand`, [dir * 0.02, 0, 0]);
    add(`${side}IndexIntermediate`, `${side}IndexProximal`, [dir * 0.02, 0, 0]);
  }
  const skeleton = createVrmSkeleton(bones);
  skeleton.capture();
  const layer = new VrmPoseLayer({ scene, lookAt: null } as unknown as VRM, bones);
  layer.captureBase();
  return { layer, bones, nodes };
}

function eulerQuat(x: number, y: number, z: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
}

function makeFrameState(options: {
  hold?: { hand: 'left' | 'right' | 'both'; pose: string } | null;
  hasClip?: boolean;
} = {}) {
  const order: string[] = [];
  const frameCtx: Array<Record<string, unknown>> = [];
  const pose = {
    reacting: false, behavior: { id: null, weight: 0 }, behaviorClaims: [], accent: null,
    scriptMotion: null, previewing: false, seated: false, stageStanceEnabled: false,
    raised: false, orientationFrame: null, bodyYaw: 0,
    stageMove: { moving: false, point: { x: 0, z: 0 } },
    propAnchor: { x: 0, y: 0, z: 0, yaw: 0 }, propScale: 1,
    setLiveliness: vi.fn(), resetOverlayBones: vi.fn(), rememberFrame: vi.fn(),
    restoreMixerFrame: vi.fn(),
    captureMixerPose: vi.fn(() => { order.push('capture'); }),
    advanceFrame: vi.fn(), applySquash: vi.fn(), prepareAttentionTurn: vi.fn(),
    freezeOrientation: vi.fn(), applyHeadOverlay: vi.fn(), applyInteractionAngles: vi.fn(),
    relaxArms: vi.fn(), guardArmHang: vi.fn(), setRoamingActive: vi.fn(),
    applyBodyIdle: vi.fn(), applyStageLimbFidget: vi.fn(),
    maskMixerHeldArm: vi.fn((hand: string) => { order.push(`mask:${hand}`); }),
    applyPropHold: vi.fn((poseId: string, hand: string) => { order.push(`hold:${poseId}:${hand}`); }),
    clampHeadComposite: vi.fn(), applyMorph: vi.fn(),
  };
  const mixer = {
    update: vi.fn(() => { order.push('mixer'); }), tickRotation: vi.fn(),
    hasDirectiveClip: options.hasClip ?? true, directiveMotionId: 'vrma:demo',
    directiveClipId: 'key-1', directiveClipName: 'Clip', hasGesture: false,
    usesProceduralPose: false, idleClipAnimatesArms: false,
  };
  const frames = {
    beginFrame: vi.fn((ctx: Record<string, unknown>) => { frameCtx.push(ctx); }),
    allows: vi.fn(() => true), commit: vi.fn(), frameAuditEnabled: false,
  };
  const face = {
    checkFlashExpiry: vi.fn(), applyExpressionLayer: vi.fn(), applyLipSync: vi.fn(),
    applyBlink: vi.fn(), lipDebug: { speaking: false, level: 0 },
  };
  const state = {
    dt: 1 / 60, t: 0.5, speaking: false, listening: false, sleeping: false,
    faceAway: false, raised: false,
    interaction: {
      tick: vi.fn(), currentPhase: 'idle', isLooping: false,
      overlayAngles: () => ({ yaw: 0, pitch: 0 }),
    },
    mixer, pose, face, frames,
    handSettle: { update: vi.fn() },
    ambient: { tick: vi.fn() },
    tension: { tick: vi.fn(() => 0) },
    props: {
      hold: options.hold ?? null, syncRoot: vi.fn(), update: vi.fn(),
      debug: { ids: [], pending: [], hold: null },
    },
    seats: { updateSequence: vi.fn() },
    tail: { update: vi.fn() },
    poseTrace: { active: false },
    camera: {}, vrm: { update: vi.fn() }, renderer: { render: vi.fn() }, scene: {},
    currentPhase: 'idle', setLastPhase: vi.fn(), getLevel: () => 0,
  };
  return { state, order, frameCtx };
}

describe('持物手 BoneMask 与 VRMA 融合', () => {
  it('maskMixerHeldArm 只回退持物臂，非持物臂保留 VRMA 写入，REST 不变', () => {
    const { layer, nodes } = makeRig();
    const base = new Map([...nodes].map(([name, node]) => [name, node.quaternion.clone()]));
    const vrmaRight = eulerQuat(0.4, 0.2, 0.1);
    const vrmaLeft = eulerQuat(-0.3, 0.25, 0.15);
    nodes.get('rightUpperArm')!.quaternion.copy(vrmaRight);
    nodes.get('rightIndexProximal')!.quaternion.copy(vrmaRight);
    nodes.get('leftUpperArm')!.quaternion.copy(vrmaLeft);
    const restHash = layer.restSummary.hash;

    layer.maskMixerHeldArm('right');

    expect(nodes.get('rightUpperArm')!.quaternion.angleTo(base.get('rightUpperArm')!)).toBeLessThan(MAX);
    expect(nodes.get('rightIndexProximal')!.quaternion.angleTo(base.get('rightIndexProximal')!)).toBeLessThan(MAX);
    expect(nodes.get('leftUpperArm')!.quaternion.angleTo(vrmaLeft)).toBeLessThan(MAX);
    expect(layer.restSummary.hash).toBe(restHash);
  });

  it('mask 后 prop:hold 接管持物臂，结果与无 VRMA 基线一致，另一臂保留 VRMA', () => {
    const masked = makeRig();
    const vrmaLeft = eulerQuat(-0.3, 0.25, 0.15);
    masked.nodes.get('rightUpperArm')!.quaternion.copy(eulerQuat(0.5, 0.3, 0.2));
    masked.nodes.get('rightIndexProximal')!.quaternion.copy(eulerQuat(0.5, 0.3, 0.2));
    masked.nodes.get('leftUpperArm')!.quaternion.copy(vrmaLeft);
    masked.layer.maskMixerHeldArm('right');
    masked.layer.applyPropHold('pose.prop-hold', 'right');

    const baseline = makeRig();
    baseline.layer.applyPropHold('pose.prop-hold', 'right');
    for (const name of ['rightUpperArm', 'rightLowerArm', 'rightHand', 'rightIndexProximal']) {
      expect(masked.nodes.get(name)!.quaternion.angleTo(baseline.nodes.get(name)!.quaternion))
        .toBeLessThan(MAX);
    }
    expect(masked.nodes.get('leftUpperArm')!.quaternion.angleTo(vrmaLeft)).toBeLessThan(MAX);
  });

  it('both 同时回退左右持物臂', () => {
    const { layer, nodes } = makeRig();
    const base = new Map([...nodes].map(([name, node]) => [name, node.quaternion.clone()]));
    const vrma = eulerQuat(0.3, 0.1, 0.2);
    nodes.get('leftUpperArm')!.quaternion.copy(vrma);
    nodes.get('rightUpperArm')!.quaternion.copy(vrma);
    layer.maskMixerHeldArm('both');
    expect(nodes.get('leftUpperArm')!.quaternion.angleTo(base.get('leftUpperArm')!)).toBeLessThan(MAX);
    expect(nodes.get('rightUpperArm')!.quaternion.angleTo(base.get('rightUpperArm')!)).toBeLessThan(MAX);
  });

  it('帧台账：VRMA claim 剔除持物臂，prop:hold 胜出且无冲突', () => {
    const { layer } = makeRig();
    const ledger = new VrmFrameLedger(layer);
    ledger.beginFrame({
      procedural: true, gazeWeight: 1, relaxWeight: 0, accent: null, reaction: null,
      propHold: { hand: 'right', pose: 'pose.prop-hold' }, scriptMotion: null, vrma: 'vrma:demo',
    });
    ledger.commit(0);
    const snap = ledger.snapshot;
    const region = (name: string) => snap.regions.find((item) => item.region === name)!;
    expect(snap.conflictCount).toBe(0);
    expect(region('rightArm').winner?.owner).toBe('prop:hold');
    expect(region('rightArm').claims.map((claim) => claim.owner)).not.toContain('script:vrma');
    expect(region('leftArm').winner?.owner).toBe('script:vrma');
    expect(region('spine').winner?.owner).toBe('script:vrma');
    expect(snap.regions.some((item) => item.claims.some(
      (claim) => claim.owner === 'script:vrma' && claim.intent === 'vrma:demo',
    ))).toBe(true);
  });

  it('帧运行时：mixer 后先按持物手回退，再 capture 与 prop:hold 后置写入', () => {
    const held = { hand: 'right' as const, pose: 'pose.prop-hold' };
    const first = makeFrameState({ hold: held, hasClip: true });
    updateVrmFrame(first.state as never);
    expect(first.order.indexOf('mixer')).toBeLessThan(first.order.indexOf('mask:right'));
    expect(first.order.indexOf('mask:right')).toBeLessThan(first.order.indexOf('capture'));
    expect(first.order.indexOf('capture'))
      .toBeLessThan(first.order.indexOf('hold:pose.prop-hold:right'));
    expect(first.state.pose.maskMixerHeldArm).toHaveBeenCalledExactlyOnceWith('right');
    expect(first.frameCtx[0]).toMatchObject({ vrma: 'vrma:demo', propHold: held });

    const noHold = makeFrameState({ hold: null, hasClip: true });
    updateVrmFrame(noHold.state as never);
    expect(noHold.state.pose.maskMixerHeldArm).not.toHaveBeenCalled();
    expect(noHold.frameCtx[0]).toMatchObject({ vrma: 'vrma:demo', propHold: null });

    const noClip = makeFrameState({ hold: held, hasClip: false });
    updateVrmFrame(noClip.state as never);
    expect(noClip.state.pose.maskMixerHeldArm).not.toHaveBeenCalled();
    expect(noClip.state.pose.applyPropHold).toHaveBeenCalledWith('pose.prop-hold', 'right');
    expect(noClip.frameCtx[0]).toMatchObject({ vrma: null, propHold: held });
  });
});
