import type { DirectiveActivity } from '../runtime/pet-directive-registry';

const COMPLETED_LOOP_LIMIT = 16;

/** loop VRMA 回执 completed 后仍在播；只保留精确停止句柄，不占 session claim。 */
export class CompletedVrmaLoops {
  private readonly byWire = new Map<string, DirectiveActivity>();

  track(activity: DirectiveActivity, completed: boolean): void {
    if (!completed || activity.vrmaLoopRequestKeys.size === 0) return;
    this.byWire.delete(activity.wireRequestId);
    this.byWire.set(activity.wireRequestId, activity);
    while (this.byWire.size > COMPLETED_LOOP_LIMIT) {
      const oldest = this.byWire.keys().next().value;
      if (oldest === undefined) break;
      this.byWire.delete(oldest);
    }
  }

  take(wireRequestId: string): DirectiveActivity | undefined {
    const activity = this.byWire.get(wireRequestId);
    this.byWire.delete(wireRequestId);
    return activity;
  }

  delete(wireRequestId: string): void {
    this.byWire.delete(wireRequestId);
  }

  values(): DirectiveActivity[] {
    return [...this.byWire.values()];
  }

  clear(): void {
    this.byWire.clear();
  }
}

/** 已 completed 的活动不能重跑 move/pose/line 清理；只停仍在播的 loop key。 */
export function stopCompletedVrmaLoops(
  activity: DirectiveActivity,
  controller: { stopVrmaDirective?(key?: string): boolean } | null,
): void {
  for (const key of activity.vrmaLoopRequestKeys) controller?.stopVrmaDirective?.(key);
}
