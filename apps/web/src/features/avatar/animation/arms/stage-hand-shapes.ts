import { FINGER_SEGMENTS, HAND_SHAPES, type FingerName } from '@wbfm/motion/poses';
import type { BoneRotation } from '../contracts';
import { handCurlScale, type HandRig } from '../skeleton';
function smoothstep(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

export type StageHandPose = 'rest' | 'fist' | 'open';
export type StageHandSide = 'left' | 'right';
export type { HandRig } from '../skeleton';

/** 静息只保留轻微屈曲；spread 向中指方向收，避免手指长期叉开。 */
export const STAGE_REST_CURL_SCALE = 0.42;
export const STAGE_REST_SPREAD: Record<FingerName, number> = {
  thumb: 0.48, index: 0.055, middle: 0, ring: -0.045, little: -0.075,
};

function spreadFor(name: FingerName, pose: StageHandPose): number {
  if (pose === 'rest') return STAGE_REST_SPREAD[name];
  const definition = HAND_SHAPES[pose === 'fist' ? 'fist' : 'open'].fingers[name];
  return definition.spread ?? 0;
}

/** 直接生成局部旋转表；调用方每帧 override，不能把结果再乘到上一帧。 */
export function stageHandBones(
  side: StageHandSide,
  pose: StageHandPose,
  weight = 1,
  rig: HandRig = 'vrm0',
): Record<string, BoneRotation> {
  const bones: Record<string, BoneRotation> = {};
  // 仅 curl Z 按 VRM 版本翻转；spread Y 与左右镜像保持原语义，待单独取证。
  const sideSign = side === 'left' ? 1 : -1;
  const curlSign = sideSign * handCurlScale(rig);
  for (const [finger, segments] of Object.entries(FINGER_SEGMENTS)) {
    const name = finger as FingerName;
    const source = HAND_SHAPES[pose === 'rest' ? 'relaxed' : pose].fingers[name];
    const curlScale = pose === 'rest' ? STAGE_REST_CURL_SCALE : 1;
    segments.forEach((segment, index) => {
      bones[`${side}${segment}`] = {
        z: curlSign * (source.curls[index] ?? 0) * curlScale * weight,
        ...(index === 0 ? { y: sideSign * spreadFor(name, pose) * weight } : {}),
      };
    });
  }
  return bones;
}

export function blendStageHandBones(
  side: StageHandSide,
  from: StageHandPose,
  to: StageHandPose,
  progress: number,
  rig: HandRig = 'vrm0',
): Record<string, BoneRotation> {
  const a = stageHandBones(side, from, 1, rig);
  const b = stageHandBones(side, to, 1, rig);
  const t = smoothstep(progress);
  const out: Record<string, BoneRotation> = {};
  for (const name of Object.keys(b)) {
    const left = a[name] ?? {};
    const right = b[name] ?? {};
    out[name] = {
      x: (left.x ?? 0) + ((right.x ?? 0) - (left.x ?? 0)) * t,
      y: (left.y ?? 0) + ((right.y ?? 0) - (left.y ?? 0)) * t,
      z: (left.z ?? 0) + ((right.z ?? 0) - (left.z ?? 0)) * t,
    };
  }
  return out;
}

/** 静息 → 收拢 → 张开 → 再收拢 → 静息；首尾均为零，避免突然跳成拳形。 */
export function openClosePose(elapsedMs: number, durationMs: number): {
  from: StageHandPose; to: StageHandPose; progress: number;
} | null {
  if (elapsedMs <= 0 || elapsedMs >= durationMs) return null;
  const closeAt = durationMs * 0.2;
  const openAt = durationMs * 0.55;
  const restAt = durationMs * 0.85;
  if (elapsedMs < closeAt) return { from: 'rest', to: 'fist', progress: smoothstep(elapsedMs / closeAt) };
  if (elapsedMs < openAt) {
    return { from: 'fist', to: 'open', progress: smoothstep((elapsedMs - closeAt) / (openAt - closeAt)) };
  }
  if (elapsedMs < restAt) {
    return { from: 'open', to: 'fist', progress: smoothstep((elapsedMs - openAt) / (restAt - openAt)) };
  }
  return { from: 'fist', to: 'rest', progress: smoothstep((elapsedMs - restAt) / (durationMs - restAt)) };
}
