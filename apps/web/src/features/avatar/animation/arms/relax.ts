import type { VrmAnimationRuntime } from '../adapters/vrm';
import { settleStageRestHands } from './stage-fidget';
import type { NormalizedBoneRef } from '../../pose/bones';

/**
 * v6.3：待机垂臂（从 VrmPoseLayer 抽出，守住 300 行门禁）。
 *
 * 舞台只保留垂臂：握拳/摊开会覆盖待机腕姿。
 */
export function relaxIdleArms(
  anim: VrmAnimationRuntime,
  weight: number,
  t: number,
  frameYaw: number,
  stageMode: boolean,
  bones: Map<string, NormalizedBoneRef>,
): void {
  anim.applyPose('pose.arms-hang', weight, t, true, frameYaw);
  if (stageMode) {
    settleStageRestHands(bones, weight);
    return;
  }
  // 左右手错开半个周期：一只手握拳/摊开时，另一只保持放松
  anim.applyMotion('motion.hand-fidget-left', t * 1000, weight);
  anim.applyMotion('motion.hand-fidget-right', t * 1000, weight, 3200);
}
