import { ARM_INTENTS } from '@wbfm/motion/poses';
import type { PoseDefinition } from '../contracts';
import type { VrmAnimationRuntime } from '../adapters/vrm';
import type { NormalizedBoneRef } from '../../pose/bones';
import type { LimbFidgetSnapshot } from './limb-fidget';
import { solveArmTargets } from './solver';
import { blendStageHandBones, openClosePose, stageHandBones } from './stage-hand-shapes';

const { HANG } = ARM_INTENTS;
const activeHands = new WeakMap<VrmAnimationRuntime, 'left' | 'right'>();

export function settleStageRestHands(anim: VrmAnimationRuntime, side: 'left' | 'right'): void {
  const pose: PoseDefinition = {
    id: `__stage-rest-${side}`, mask: { include: [`${side}Arm`] }, bones: stageHandBones(side, 'rest', 1, anim.handRig),
  };
  anim.applyPoseDefinition(pose);
}

const FOREARM_FLEX: Record<'left' | 'right', [number, number, number]> = {
  left: [0.015, 0.08, 0.999],
  right: [-0.015, 0.08, 0.999],
};

function applyHand(anim: VrmAnimationRuntime, side: 'left' | 'right', bones: PoseDefinition['bones']): void {
  anim.applyPoseDefinition({ id: `__stage-hand-${side}`, mask: { include: [`${side}Arm`] }, bones });
}

/** 每帧从本帧 clip/REST 重算，禁止把结果乘到上一帧。 */
export function applyStageArmFidget(
  anim: VrmAnimationRuntime,
  bones: Map<string, NormalizedBoneRef>,
  frameYaw: number,
  fidget: LimbFidgetSnapshot,
  blocked = false,
): void {
  const { kind, side, weight, elapsedMs } = fidget;
  if (weight <= 0) {
    const previous = activeHands.get(anim);
    if (previous && !blocked) settleStageRestHands(anim, previous);
    activeHands.delete(anim);
    return;
  }
  if (kind === 'hand' || kind === 'openClose') {
    activeHands.set(anim, side);
    if (kind === 'hand') {
      applyHand(anim, side, blendStageHandBones(side, 'rest', 'fist', weight, anim.handRig));
      return;
    }
    const phase = openClosePose(elapsedMs, 5_000);
    if (phase) applyHand(anim, side, blendStageHandBones(side, phase.from, phase.to, phase.progress, anim.handRig));
    else settleStageRestHands(anim, side);
    return;
  }
  const previous = activeHands.get(anim);
  if (previous) { settleStageRestHands(anim, previous); activeHands.delete(anim); }
  if (kind === 'forearm' && weight > 0) {
    const hang = HANG[side];
    solveArmTargets(bones, side, hang.upper, FOREARM_FLEX[side], hang.palm ?? null,
      weight * 0.5, frameYaw, weight * 0.34);
  }
}
