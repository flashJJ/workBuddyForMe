import type { NormalizedBoneRef } from '../../pose/bones';
import { curlHands } from '../adapters/vrm-executors';
import type { HandRig } from '../skeleton';
import { settleHangPalms } from './solver';

/**
 * 待机手部补正：手臂由 idle clip 驱动（relaxWeight=0）时，clip 通常不含手骨轨道，
 * 上一段手势/反应/预览/持物写下的腕 roll 与手型会永久残留，看起来像手被拧断。
 *
 * 只按当前前臂方向滚回垂臂掌心并恢复自然手指，不改手臂方向：
 * - 在写者结束后短暂窗口内调用，避免长期覆盖 idle clip 自身的腕姿；
 * - 单独成文件，避免 VrmPoseLayer 触碰 300 行硬门禁。
 */
export function settleIdleHands(
  bones: Map<string, NormalizedBoneRef>,
  frameYaw = 0,
  weight = 1,
  rig: HandRig = 'vrm0',
): void {
  if (weight <= 0) return;
  settleHangPalms(bones, frameYaw, weight);
  curlHands(bones, weight, rig);
}
