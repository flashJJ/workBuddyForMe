import type { VrmPoseTrace, PoseTraceFrameMeta } from './vrm-pose-trace';
import type { VrmPoseLayer } from './vrm-pose-layer';
import type { PropHold } from './props/vrm-prop-layer';
import type { PerspectiveCamera } from 'three';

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

export function sampleControllerTrace(
  trace: VrmPoseTrace,
  pose: VrmPoseLayer,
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
    camera,
  };
  trace.sample(meta);
}
