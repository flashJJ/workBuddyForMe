import * as THREE from 'three';
import type { VrmPoseTrace, PoseTraceFrameMeta } from './vrm-pose-trace';
import type { PropHold } from './props/vrm-prop-layer';
import type { PerspectiveCamera } from 'three';
import type { OrientationFrame } from '@wbfm/shared/schemas';

/** v7.7 父节点判伪：读取父节点世界偏航角；无父节点返回 null，不写 scene 或骨骼。 */
export function parentWorldYawOf(scene: THREE.Object3D): number | null {
  const parent = scene.parent;
  if (!parent) return null;
  const q = parent.getWorldQuaternion(new THREE.Quaternion());
  const yaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
  return Number.isFinite(yaw) ? yaw : null;
}

/** T9.2：把 controller 帧状态收敛成 trace meta，避免 update() 膨胀。 */
/** capture 的包装：保留原闭包执行顺序，仅在启用时记录前后摘要。 */
export function capturePoseBaseWithTrace(
  trace: VrmPoseTrace | null,
  fromFit: boolean,
  capture: () => void,
): void {
  if (trace) trace.captureBase(fromFit, capture);
  else capture();
}

/** trace 采样所需的最小姿态视图；避免反向依赖 VrmPoseLayer 形成 barrel 环。 */
export interface PoseTraceState {
  behavior: { id: string | null; weight?: number };
  scriptMotion: string | null;
  orientationFrame?: OrientationFrame | null;
  bodyYaw?: number;
  attentionDecision?: unknown;
  headOverlayDebug?: unknown;
  restSummary?: unknown;
  armFrame?: unknown;
  boneDebug?: unknown;
}

/** dev/CDP 只读空间快照；仅含注意力 id/generation 与角度，不含屏幕原文、窗口标题或 provider 身份。 */
export function spatialDebugSnapshot(pose: PoseTraceState): Record<string, unknown> {
  const frame = pose.orientationFrame;
  return {
    frameId: frame?.frameId ?? null, attentionYaw: frame?.attentionYaw ?? null,
    movementYaw: frame?.movementYaw ?? null, turnYaw: frame?.turnYaw ?? null,
    sceneFacingCurrent: frame?.sceneFacingCurrent ?? null, sceneFacingLock: frame?.sceneFacingLock ?? null,
    rootYaw: frame?.rootYaw ?? null, delta: frame?.delta ?? null,
    effectiveBodyYaw: frame?.effectiveBodyYaw ?? null, parentWorldYaw: frame?.parentWorldYaw ?? null,
    sceneRotationY: pose.bodyYaw ?? null,
    decision: pose.attentionDecision ?? null, headOverlay: pose.headOverlayDebug ?? null,
    rest: pose.restSummary ?? null,
    arm: pose.armFrame ?? null,
    boneComposite: pose.boneDebug ?? null,
  };
}

export function sampleControllerTrace(
  trace: VrmPoseTrace,
  pose: PoseTraceState,
  camera: PerspectiveCamera,
  frame: { t: number; dt: number; propHold: PropHold | null },
): void {
  if (!trace.active) return;
  const meta: PoseTraceFrameMeta = {
    t: frame.t,
    dt: frame.dt,
    behavior: pose.behavior.id,
    behaviorWeight: pose.behavior.weight,
    scriptMotion: pose.scriptMotion,
    prop: frame.propHold?.pose ?? null,
    hand: frame.propHold?.hand ?? null,
    orientation: pose.orientationFrame ?? null,
    sceneRotationY: pose.bodyYaw ?? null,
    camera,
  };
  trace.sample(meta);
}
