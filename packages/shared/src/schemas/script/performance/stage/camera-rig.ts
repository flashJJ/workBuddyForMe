/**
 * v6.2 M0：真实运镜契约（纯数据）。
 *
 * 在 `fitVrmToCamera` 的基准取景（距离 3.0、FOV 35）之上叠加：
 * 距离倍率、FOV、注视点抬升、横向偏移与切换时长。
 * 渲染端只消费本表，不在各处散落数值；桌宠与舞台共用同一份 preset。
 */

import type { CameraPreset } from '../../cues';

export interface CameraRigView {
  /** 相机距离倍率：1 = fit 基准距离（3.0） */
  distance: number;
  /** 垂直 FOV（度） */
  fov: number;
  /** 注视点相对模型高度中心的抬升（0..0.3） */
  lookLift: number;
  /** 横向偏移（相对模型宽度，-0.2..0.2；过肩用） */
  lateral: number;
}

/** 预设在镜头之间切换的默认时长（与 v6.0 的 camera cue durationMs 对齐） */
export const CAMERA_RIG_DURATION_MS = 600;
/** 切换缓动：避免线性推拉产生机械感 */
export const CAMERA_RIG_EASE = 'easeInOutCubic' as const;

/**
 * 五档 preset 的取景参数。
 * 不变量：wide 距离最大、close 距离最小；close/over-shoulder 的 FOV 小于 wide。
 */
export const CAMERA_RIG_VIEWS: Readonly<Record<CameraPreset, CameraRigView>> = {
  wide: { distance: 1, fov: 35, lookLift: 0, lateral: 0 },
  follow: { distance: 0.92, fov: 35, lookLift: 0.03, lateral: 0 },
  medium: { distance: 0.84, fov: 34, lookLift: 0.08, lateral: 0 },
  'over-shoulder': { distance: 0.78, fov: 33, lookLift: 0.1, lateral: 0.12 },
  close: { distance: 0.68, fov: 32, lookLift: 0.14, lateral: 0 },
};

export function cameraRigFor(preset: CameraPreset): CameraRigView {
  return CAMERA_RIG_VIEWS[preset];
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/** 帧间插值：渲染端按 0..1 进度调用，避免切换时跳变 */
export function lerpCameraRig(
  from: CameraRigView,
  to: CameraRigView,
  t: number,
): CameraRigView {
  const clamped = Math.min(1, Math.max(0, t));
  return {
    distance: lerp(from.distance, to.distance, clamped),
    fov: lerp(from.fov, to.fov, clamped),
    lookLift: lerp(from.lookLift, to.lookLift, clamped),
    lateral: lerp(from.lateral, to.lateral, clamped),
  };
}
