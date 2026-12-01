import type { VrmPoseLayer } from './vrm-pose-layer';

/** 手部写者结束后保留的补正窗口（帧，约 0.5s） */
const SETTLE_FRAMES = 30;

type HandSettleTarget = Pick<
  VrmPoseLayer,
  'reacting' | 'accent' | 'behavior' | 'scriptMotion' | 'previewing' | 'settleHands'
>;

/**
 * 待机手部补正调度（见 animation/arms/settle.ts）：
 * - 手势/反应/预览/持物等写者活动时，重置补正窗口；
 * - 写者结束后、垂臂层让位（relaxWeight=0）的短暂窗口内补正腕 roll 与手型；
 * - 窗口结束即停手，避免长期覆盖 idle clip 自身的腕姿。
 */
export class VrmHandSettle {
  private frames = 0;

  update(args: {
    pose: HandSettleTarget;
    gesture: boolean;
    hasProp: boolean;
    relaxable: boolean;
    relaxWeight: number;
  }): void {
    const { pose, gesture, hasProp, relaxable, relaxWeight } = args;
    const writerActive =
      gesture || hasProp || pose.reacting || pose.accent !== null ||
      pose.behavior.id !== null || pose.scriptMotion !== null || pose.previewing;
    if (writerActive) this.frames = SETTLE_FRAMES;
    if (!relaxable || relaxWeight !== 0 || hasProp || this.frames <= 0) return;
    pose.settleHands(1);
    this.frames -= 1;
  }
}
