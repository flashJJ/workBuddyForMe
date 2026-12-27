import type * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { MotionMixer } from '../vrm-motion-mixer';
import type { VrmFaceLayer } from '../vrm-face-layer';
import type { VrmPoseLayer } from '../vrm-pose-layer';
import type { InteractionPhase, VrmInteractionState } from '../vrm-interaction-state';
import type { VrmFrameLedger } from '../overlay/vrm-frame-ledger';
import type { VrmHandSettle } from '../vrm-hand-settle';
import type { VrmAmbient } from '../overlay/vrm-ambient';
import type { VrmTension } from '../overlay/vrm-tension';
import type { VrmSeatControls } from '../overlay/seating/vrm-seat-controls';
import type { VrmPropLayer } from '../props/vrm-prop-layer';
import type { VrmTailLayer } from '../asset';
import { sampleControllerTrace } from '../pose-trace-wiring';
import type { VrmPoseTrace } from '../vrm-pose-trace';
import type { PetRoamingMotionState } from '@wbfm/shared/pet';
import {
  isRoamingGaitBlocked, type RoamingGaitLayer,
} from '../../animation/locomotion/roaming/roaming-gait-layer';

interface VrmFrameRuntimeState {
  readonly dt: number;
  readonly t: number;
  readonly speaking: boolean;
  readonly listening: boolean;
  readonly sleeping: boolean;
  readonly faceAway: boolean;
  readonly raised: boolean;
  readonly interaction: VrmInteractionState;
  readonly mixer: MotionMixer;
  readonly pose: VrmPoseLayer;
  readonly face: VrmFaceLayer;
  readonly frames: VrmFrameLedger;
  readonly handSettle: VrmHandSettle;
  readonly ambient: VrmAmbient;
  readonly tension: VrmTension;
  readonly props: VrmPropLayer;
  readonly seats: VrmSeatControls;
  readonly tail: VrmTailLayer;
  readonly poseTrace: VrmPoseTrace;
  readonly camera: THREE.PerspectiveCamera;
  readonly vrm: VRM;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly currentPhase: InteractionPhase;
  readonly roaming?: RoamingGaitLayer | null;
  readonly roamingMotion?: PetRoamingMotionState | null;
  readonly getLevel: () => number;
  setLastPhase(phase: InteractionPhase): void;
}

/** 单帧写入顺序集中在一个行为轴；Controller 只提供状态与生命周期。 */
export function updateVrmFrame(state: VrmFrameRuntimeState): void {
  const { pose, mixer, interaction, face, props } = state;
  const propHold = props.hold;
  interaction.tick();
  const phase = interaction.currentPhase;
  if (phase !== state.currentPhase) {
    if (phase === 'loop') { if (mixer.beginHoldMotion()) pose.stopReaction(); }
    else if (phase === 'end') mixer.endHoldMotion();
    state.setLastPhase(phase);
  }
  const snapshot = {
    sleeping: state.sleeping,
    raised: state.raised,
    touching: pose.reacting || phase !== 'idle',
    behavior: pose.behavior.id !== null,
    speaking: state.speaking,
    faceAway: state.faceAway,
  };
  pose.setLiveliness({ tension: state.tension.tick(state.dt, snapshot) });
  pose.resetOverlayBones();
  pose.rememberFrame();
  pose.restoreMixerFrame();
  mixer.update(state.dt);
  // 持物手 BoneMask 融合：VRMA 写入 mixer 后回退持物臂，由后置 prop:hold 独占。
  if (propHold && mixer.hasDirectiveClip) pose.maskMixerHeldArm(propHold.hand);
  pose.captureMixerPose();
  pose.advanceFrame(state.dt);
  mixer.tickRotation(state.dt);
  pose.applySquash();
  face.checkFlashExpiry();
  const procedural = mixer.hasDirectiveClip || mixer.usesProceduralPose;
  const gazeWeight = mixer.hasGesture || interaction.isLooping ? 0.25 : 1;
  const roamingMotion = state.roamingMotion ?? null;
  const roamingBlocked = isRoamingGaitBlocked({
    sleeping: state.sleeping, raised: state.raised, seated: pose.seated, previewing: pose.previewing,
    scriptBusy: pose.scriptMotion !== null, behaviorBusy: pose.behavior.id !== null,
    accentBusy: pose.accent !== null, reacting: pose.reacting, stageMoving: pose.stageMove.moving,
    propHold: propHold !== null,
  });
  const roamingClaim = state.roaming?.willClaim(roamingMotion, roamingBlocked) ?? false;
  // 台词/动作手势与交互期间只让步双臂；腿仍可步行，脊柱继续由现有姿态通道拥有。
  const roamingArms = roamingClaim && !mixer.hasGesture && phase === 'idle';
  pose.prepareAttentionTurn({ now: Date.now(), dt: state.dt, movementYaw: 0 });
  pose.freezeOrientation(state.t, state.dt, procedural, gazeWeight);
  pose.applyHeadOverlay(state.t, procedural, state.dt, gazeWeight, propHold?.hand ?? null);
  const angles = interaction.overlayAngles();
  pose.applyInteractionAngles(angles.yaw, angles.pitch);
  const gestureBlocksArms = typeof mixer.gestureControlsArms === 'boolean' ? mixer.gestureControlsArms : mixer.hasGesture;
  const relaxable = !gestureBlocksArms && !(pose.reacting && pose.reactingArms) && !interaction.isLooping && !state.raised &&
    !pose.seated && pose.behavior.id === null && pose.accent === null &&
    pose.scriptMotion === null;
  const activeAnimatesArms = typeof mixer.activeClipAnimatesArms === 'boolean' ? mixer.activeClipAnimatesArms : mixer.idleClipAnimatesArms;
  const relaxWeight = !relaxable ? 0 : procedural || !activeAnimatesArms ? 1 : 0;
  // 摆臂与 idle:relax 同属 motion 优先级；漫游帧直接不启用垂臂 claim，避免假冲突。
  const frameRelaxWeight = roamingArms ? 0 : relaxWeight;
  state.frames.beginFrame({
    procedural, gazeWeight, relaxWeight: frameRelaxWeight, accent: pose.accent,
    reaction: pose.reaction, propHold, scriptMotion: pose.scriptMotion, locomotion: roamingClaim,
    locomotionArms: roamingArms,
    vrma: mixer.hasDirectiveClip ? (mixer.directiveMotionId ?? 'vrma') : null,
  });
  if (!roamingArms) {
    if (frameRelaxWeight > 0 && state.frames.allows('idle:relax')) pose.relaxArms(frameRelaxWeight, state.t);
    else if (relaxable && state.frames.allows('idle:relax')) pose.guardArmHang(state.t);
  }
  const limbBlocked = state.sleeping || state.faceAway || state.raised || pose.reacting ||
    pose.seated || pose.previewing || pose.accent !== null || pose.behavior.id !== null ||
    pose.scriptMotion !== null || mixer.hasGesture || phase !== 'idle' ||
    pose.stageMove.moving || propHold !== null;
  pose.setRoamingActive(roamingClaim);
  pose.applyBodyIdle(state.t, state.dt, interaction.isLooping, procedural, state.speaking);
  // 真机回归：漫游首帧跳过 relaxArms 且会从静止重捕 idle 基线；帧首手臂刚被还原为 REST，
  // 先写入待机垂臂供重捕（随后立即被漫游摆臂覆写），避免把水平 T/A-pose 锁成手臂基线。
  if (roamingArms && relaxable && relaxWeight > 0 && state.roaming?.willCaptureIdleBaseline) {
    pose.relaxArms(relaxWeight, state.t);
  }
  state.roaming?.applyFrame(state.dt, roamingMotion, roamingBlocked, roamingArms);
  props.syncRoot(pose.propAnchor, pose.propScale);
  state.seats.updateSequence(state.dt * 1000);
  pose.applyStageLimbFidget(performance.now(), limbBlocked);
  state.handSettle.update({ pose, gesture: mixer.hasGesture, hasProp: propHold !== null, relaxable, relaxWeight });
  if (propHold && state.frames.allows('prop:hold')) {
    pose.applyPropHold(propHold.pose, propHold.hand);
  }
  state.frames.commit(performance.now());
  state.ambient.tick(performance.now(), {
    sleeping: state.sleeping,
    away: state.faceAway,
    speaking: state.speaking,
    listening: state.listening,
    gestureBusy: mixer.hasGesture,
    scriptBusy: pose.scriptMotion !== null || pose.behavior.id !== null,
    interactionBusy: phase !== 'idle',
  });
  pose.clampHeadComposite();
  sampleControllerTrace(state.poseTrace, pose, state.camera, { t: state.t, dt: state.dt, propHold });
  state.vrm.update(state.dt);
  state.tail.update(state.t);
  props.update(state.dt * 1000);
  face.applyExpressionLayer(state.speaking, state.dt, pose.stageStanceEnabled);
  face.applyLipSync(state.speaking, state.getLevel, state.dt);
  // 生产帧审计关闭时不构造样本，也不读取 props.debug 的临时数组。
  if (state.frames.frameAuditEnabled !== false) {
    const motionDirective = pose.scriptMotionDirective;
    const propDebug = props.debug;
    state.frames.recordAssociation?.({
      frameId: pose.orientationFrame?.frameId ?? null,
      t: state.t,
      directiveKey: mixer.directiveClipId ?? motionDirective?.key ?? null,
      backend: mixer.hasDirectiveClip ? 'vrma' : motionDirective ? 'procedural' : null,
      clipName: mixer.hasDirectiveClip
        ? mixer.directiveClipName
        : motionDirective?.resolvedId ?? mixer.currentClipName,
      assetId: mixer.directiveMotionId ?? motionDirective?.assetId ?? null,
      scriptMotion: pose.scriptMotion,
      behavior: pose.behavior.id,
      lip: face.lipDebug ?? { speaking: false, level: 0 },
      prop: { ids: propDebug?.ids ?? [], pose: propHold?.pose ?? null, hand: propHold?.hand ?? null },
      root: {
        yaw: pose.orientationFrame?.rootYaw ?? null,
        sceneRotationY: pose.bodyYaw ?? null,
        x: pose.stageMove?.point?.x ?? 0,
        z: pose.stageMove?.point?.z ?? 0,
      },
    });
  }
  face.applyBlink(state.dt, state.listening);
  pose.applyMorph();
  state.renderer.render(state.scene, state.camera);
}
