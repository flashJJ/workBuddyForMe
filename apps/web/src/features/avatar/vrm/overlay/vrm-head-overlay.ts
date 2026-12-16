import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { GAZE_IDLE_RESET_MS, GAZE_SMOOTH, GazeSaccadeState, normalizeGaze, rigPitchSign } from '../../performance/gaze';
import { smoothDamp } from '../../animation/math';
import { GestureState, type ProceduralGestureKind } from '../../performance/gesture';
import type { NormalizedBoneRef } from '../../pose/bones';
import {
  aimEyeTarget,
  applyClipHead,
  applyNeckIdlePitch,
  applyProceduralHead,
  applySpineYaw,
} from '../../pose/head-overlay';
import { resolveGazeTarget } from '../../pose/gaze-resolver';
import type { VrmAnimationRuntime } from '../../animation/adapters/vrm';

const ROLL_AXIS = new THREE.Vector3(0, 0, 1);

/** 头部/脊柱/眼目标的唯一叠加写者；不含行为时钟与身体 root。 */
export class VrmHeadOverlay {
  private gazeNx = 0;
  private gazeNy = 0;
  private lastGazeAt = 0;
  private headYaw = 0;
  private headPitch = 0;
  private spineYaw = 0;
  private headYawOffset = 0;
  private readonly saccade = new GazeSaccadeState();
  private eyeSaccade = { yaw: 0, pitch: 0 };
  private headSaccade = { yaw: 0, pitch: 0 };
  private readonly gazeTarget = new THREE.Object3D();
  private readonly headWorld = new THREE.Vector3();
  private readonly gesture = new GestureState();
  private readonly pitchSign: number;

  constructor(
    private readonly vrm: VRM,
    private readonly normBones: Map<string, NormalizedBoneRef>,
  ) {
    const headBone = normBones.get('head');
    this.pitchSign = headBone ? rigPitchSign(headBone.node) : 1;
    this.lastGazeAt = performance.now();
    if (vrm.lookAt) vrm.lookAt.target = this.gazeTarget;
  }

  get rigPitch(): number { return this.pitchSign; }

  /** v7.7 只读采样：头颈叠加角与眼睛目标（不写骨骼，不含 morph/文本）。 */
  get debug(): {
    headYaw: number; headPitch: number; spineYaw: number;
    eyeSaccade: { yaw: number; pitch: number };
    headSaccade: { yaw: number; pitch: number };
    lookAt: boolean;
    gazeTarget: [number, number, number] | null;
  } {
    const target = this.gazeTarget.position;
    const targetValid = [target.x, target.y, target.z].every(Number.isFinite);
    return {
      headYaw: this.headYaw, headPitch: this.headPitch, spineYaw: this.spineYaw,
      eyeSaccade: { ...this.eyeSaccade }, headSaccade: { ...this.headSaccade },
      lookAt: Boolean(this.vrm.lookAt),
      gazeTarget: this.vrm.lookAt && targetValid ? [target.x, target.y, target.z] : null,
    };
  }

  setGaze(nx: number, ny: number): void {
    const [x, y] = normalizeGaze(nx, ny);
    this.gazeNx = x;
    this.gazeNy = y;
    this.lastGazeAt = performance.now();
  }

  clearGaze(): void { this.gazeNx = 0; this.gazeNy = 0; }
  nudge(): void { this.headYawOffset = (Math.random() - 0.5) * 0.15; }
  playGesture(kind: ProceduralGestureKind): void { this.gesture.play(kind); }
  resetGesture(): void { this.gesture.reset(); }

  update(
    t: number, procedural: boolean, dt: number, gazeWeight: number, muted: boolean, sleeping: boolean,
    anim: VrmAnimationRuntime,
    attention: { headYaw: number; headPitch: number; spineYaw: number } | null = null,
  ): void {
    const headRef = this.normBones.get('head');
    if (!headRef) return;
    const target = attention
      ? { headYaw: attention.headYaw, headPitch: attention.headPitch * this.pitchSign, spineYaw: attention.spineYaw }
      : resolveGazeTarget({
        t,
        pointerX: this.gazeNx,
        pointerY: this.gazeNy,
        gazeWeight,
        idle: performance.now() - this.lastGazeAt > GAZE_IDLE_RESET_MS,
        muted,
        sleeping,
        look: anim.activeLookTarget,
        lookWeight: anim.activeLookWeight,
        pitchSign: this.pitchSign,
      });
    const saccade = this.saccade.update(performance.now(), dt, muted);
    this.eyeSaccade = this.vrm.lookAt ? saccade : { yaw: 0, pitch: 0 };
    const headTarget = this.vrm.lookAt ? saccade : { yaw: 0, pitch: 0 };
    this.headSaccade.yaw = smoothDamp(this.headSaccade.yaw, headTarget.yaw, GAZE_SMOOTH.head * 0.8, dt);
    this.headSaccade.pitch = smoothDamp(this.headSaccade.pitch, headTarget.pitch, GAZE_SMOOTH.head * 0.8, dt);
    this.headYaw = smoothDamp(this.headYaw, target.headYaw + this.headSaccade.yaw + (this.vrm.lookAt ? 0 : saccade.yaw), GAZE_SMOOTH.head, dt);
    this.headPitch = smoothDamp(this.headPitch, target.headPitch + this.headSaccade.pitch + (this.vrm.lookAt ? 0 : saccade.pitch), GAZE_SMOOTH.head, dt);
    this.spineYaw = smoothDamp(this.spineYaw, target.spineYaw, GAZE_SMOOTH.spine, dt);
    this.applySpineTilt();
    this.applyNeckPitch();
    this.applyEyeTarget(headRef);
    const g = this.gesture.update();
    if (procedural) applyProceduralHead(headRef, t, this.headYaw, this.headPitch, this.headYawOffset, g, this.pitchSign);
    else applyClipHead(headRef, this.headYaw, this.headPitch, this.headYawOffset, g, this.pitchSign);
    const rollQ = g.roll === 0 ? null : new THREE.Quaternion().setFromAxisAngle(ROLL_AXIS, g.roll);
    if (rollQ) headRef.node.quaternion.premultiply(rollQ);
    this.headYawOffset *= 0.85;
    if (Math.abs(this.headYawOffset) < 0.003) this.headYawOffset = 0;
  }

  private applySpineTilt(): void {
    const spine = this.normBones.get('spine');
    if (spine && this.spineYaw !== 0) applySpineYaw(spine, this.spineYaw);
  }

  private applyNeckPitch(): void {
    const neck = this.normBones.get('neck');
    if (neck) applyNeckIdlePitch(neck, this.pitchSign);
  }

  private applyEyeTarget(headRef: NormalizedBoneRef): void {
    aimEyeTarget(Boolean(this.vrm.lookAt), headRef, this.headYaw, this.headPitch, this.gazeTarget, this.headWorld, this.eyeSaccade);
  }
}
