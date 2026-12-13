import type { StagePropCue } from '../script/script-prop';

/** StageActor 实际用到的控制器最小面（结构兼容 VrmController） */
export interface StagePropCueController {
  attachProp?(id: string, on?: boolean): Promise<boolean>;
  showProp?(id: string, on?: boolean): Promise<boolean>;
  useProp?(id: string): boolean;
  sitAtProp?(id: string): { ok: boolean; reasons: string[] };
  standUp?(): void;
}

/**
 * 执行一条舞台道具 cue。
 * 返回 false 表示控制器/异步资产尚未就绪，StageActor 的重试循环稍后再试。
 *
 * sit 会在本席按需显示椅子：共享道具只挂在 owner 画布，其他演员不能依赖它；
 * 因此每个要坐下的演员都在自己的道具层持有同一把椅子的本地实例。
 */
export function applyStagePropCue(
  controller: StagePropCueController,
  cue: StagePropCue,
): boolean {
  switch (cue.action) {
    case 'use':
      return controller.useProp?.(cue.prop) ?? false;
    case 'sit':
      void controller.showProp?.(cue.prop, true);
      return controller.sitAtProp?.(cue.prop).ok ?? false;
    case 'stand':
      controller.standUp?.();
      return true;
    case 'show':
      void controller.showProp?.(cue.prop, true);
      return true;
    case 'hide':
      // 不在这里无条件 standUp：广播 hide chair 时，其他演员可能并未使用该实例。
      // VrmPropLayer.release → onSeatReleased 会按 currentPropId/序列归属精确起身。
      void controller.showProp?.(cue.prop, false);
      return true;
    case 'attach':
      void controller.attachProp?.(cue.prop, true);
      return true;
    case 'detach':
      void controller.attachProp?.(cue.prop, false);
      return true;
  }
}
