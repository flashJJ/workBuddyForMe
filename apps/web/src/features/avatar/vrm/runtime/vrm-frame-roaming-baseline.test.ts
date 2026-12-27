import { describe, expect, it, vi } from 'vitest';
import { updateVrmFrame } from './vrm-frame-runtime';

function makeRoamState(options: { captureBaseline?: boolean } = {}) {
  const order: string[] = [];
  const pose = {
    reacting: false, behavior: { id: null, weight: 0 }, behaviorClaims: [], accent: null,
    scriptMotion: null, previewing: false, seated: false, stageStanceEnabled: false,
    raised: false, orientationFrame: null, bodyYaw: 0,
    stageMove: { moving: false, point: { x: 0, z: 0 } },
    propAnchor: { x: 0, y: 0, z: 0, yaw: 0 }, propScale: 1,
    setLiveliness: vi.fn(), resetOverlayBones: vi.fn(), rememberFrame: vi.fn(), restoreMixerFrame: vi.fn(),
    captureMixerPose: vi.fn(), advanceFrame: vi.fn(), applySquash: vi.fn(), prepareAttentionTurn: vi.fn(),
    freezeOrientation: vi.fn(), applyHeadOverlay: vi.fn(), applyInteractionAngles: vi.fn(),
    relaxArms: vi.fn(() => { order.push('relax'); }), guardArmHang: vi.fn(), setRoamingActive: vi.fn(),
    applyBodyIdle: vi.fn(), applyStageLimbFidget: vi.fn(), maskMixerHeldArm: vi.fn(),
    applyPropHold: vi.fn(), clampHeadComposite: vi.fn(), applyMorph: vi.fn(),
  };
  const mixer = {
    update: vi.fn(), tickRotation: vi.fn(), hasDirectiveClip: false, directiveMotionId: null,
    directiveClipId: null, directiveClipName: null, hasGesture: false,
    usesProceduralPose: true, idleClipAnimatesArms: false,
  };
  const frames = { beginFrame: vi.fn(), allows: vi.fn(() => true), commit: vi.fn(), frameAuditEnabled: false };
  const face = {
    checkFlashExpiry: vi.fn(), applyExpressionLayer: vi.fn(), applyLipSync: vi.fn(),
    applyBlink: vi.fn(), lipDebug: { speaking: false, level: 0 },
  };
  const roaming = {
    willClaim: vi.fn(() => true),
    willCaptureIdleBaseline: options.captureBaseline ?? true,
    applyFrame: vi.fn(() => { order.push('applyFrame'); return true; }),
  };
  const state = {
    dt: 1 / 60, t: 0.5, speaking: false, listening: false, sleeping: false, faceAway: false, raised: false,
    interaction: {
      tick: vi.fn(), currentPhase: 'idle', isLooping: false,
      overlayAngles: () => ({ yaw: 0, pitch: 0 }),
    },
    mixer, pose, face, frames,
    handSettle: { update: vi.fn() },
    ambient: { tick: vi.fn() },
    tension: { tick: vi.fn(() => 0) },
    props: { hold: null, syncRoot: vi.fn(), update: vi.fn(), debug: { ids: [], pending: [], hold: null } },
    seats: { updateSequence: vi.fn() },
    tail: { update: vi.fn() },
    poseTrace: { active: false },
    camera: {}, vrm: { update: vi.fn() }, renderer: { render: vi.fn() }, scene: {},
    currentPhase: 'idle', setLastPhase: vi.fn(), getLevel: () => 0,
    roaming,
    roamingMotion: {
      kind: 'start', active: true, moving: true, paused: false, movementId: 'roam-idle-arm',
      windowGeneration: 1, direction: 1, actualSpeedDip: 0, targetSpeedDip: 140,
      bounds: null, timestamp: 1, receivedAt: 1,
    },
  };
  return { state, order, pose, frames, roaming };
}

describe('漫游首帧待机垂臂基线（真机回归）', () => {
  it('首帧重捕 idle 基线前先写入待机垂臂供捕获，再由漫游摆臂覆写，台账仍记 locomotion 手臂', () => {
    const { state, order, pose, frames, roaming } = makeRoamState({ captureBaseline: true });
    updateVrmFrame(state as never);
    expect(pose.relaxArms).toHaveBeenCalledTimes(1);
    expect(order.indexOf('relax')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('relax')).toBeLessThan(order.indexOf('applyFrame'));
    expect(roaming.applyFrame).toHaveBeenCalledTimes(1);
    expect(frames.beginFrame).toHaveBeenCalledWith(expect.objectContaining({
      locomotionArms: true, relaxWeight: 0,
    }));
  });

  it('已捕获 idle 基线后漫游帧不再额外写垂臂', () => {
    const { state, pose, roaming } = makeRoamState({ captureBaseline: false });
    updateVrmFrame(state as never);
    expect(pose.relaxArms).not.toHaveBeenCalled();
    expect(roaming.applyFrame).toHaveBeenCalledTimes(1);
  });
});
