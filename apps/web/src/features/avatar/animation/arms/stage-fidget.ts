import { ARM_INTENTS } from '@wbfm/motion/poses';
import type { BoneRotation, PoseDefinition } from '../contracts';
import type { VrmAnimationRuntime } from '../adapters/vrm';
import { curlHands } from '../adapters/vrm-executors';
import type { NormalizedBoneRef } from '../../pose/bones';
import type { LimbFidgetSnapshot } from './limb-fidget';
import { solveArmTargets } from './solver';

const { HANG } = ARM_INTENTS;
const activeHands = new WeakMap<VrmAnimationRuntime, 'left' | 'right'>();
/** 舞台静止手型比通用 relaxed 更舒展，避免长时间像握着隐形物体。 */
export const STAGE_REST_FINGER_SCALE = 0.55;

export function settleStageRestHands(bones: Map<string, NormalizedBoneRef>, weight: number): void {
  curlHands(bones, weight * STAGE_REST_FINGER_SCALE);
}

/** 前臂朝角色正前方屈起；X 只保留极小左右差异，避免变成侧举。 */
const FOREARM_FLEX: Record<'left' | 'right', [number, number, number]> = {
  left: [0.015, 0.08, 0.999],
  right: [-0.015, 0.08, 0.999],
};

function gentleFist(side: 'left' | 'right', weight: number): PoseDefinition {
  const bones: Record<string, BoneRotation> = {};
  const curls = [1.15, 1.55, 0.9];
  for (const finger of ['Index', 'Middle', 'Ring', 'Little'] as const) {
    for (const [index, segment] of ['Proximal', 'Intermediate', 'Distal'].entries()) {
      bones[`${side}${finger}${segment}`] = {
        z: (side === 'left' ? 1 : -1) * curls[index]! * weight * (finger === 'Little' ? 1.05 : 1),
      };
    }
  }
  for (const [index, segment] of ['ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal'].entries()) {
    bones[`${side}${segment}`] = { z: (side === 'left' ? 1 : -1) * [0.35, 0.55, 0.3][index]! * weight };
  }
  return { id: `__stage-gentle-fist-${side}`, mask: { include: [`${side}Arm`] }, bones };
}

/** 从当前帧基准做一次性轻握拳；weight 已包含单峰包络，绝不逐帧相乘。 */
export function applyStageArmFidget(
  anim: VrmAnimationRuntime,
  bones: Map<string, NormalizedBoneRef>,
  frameYaw: number,
  fidget: LimbFidgetSnapshot,
): void {
  const { kind, side, weight } = fidget;
  if (!(weight > 0)) {
    const previous = activeHands.get(anim);
    if (previous) {
      settleStageRestHands(bones, 1);
      activeHands.delete(anim);
    }
    return;
  }
  if (kind === 'hand') {
    activeHands.set(anim, side);
    const pose = gentleFist(side, weight);
    anim.applyPoseDefinition(pose);
    return;
  }
  if (kind === 'forearm') {
    const hang = HANG[side];
    solveArmTargets(bones, side, hang.upper, FOREARM_FLEX[side], hang.palm ?? null,
      weight * 0.5, frameYaw, weight * 0.34);
  }
}
