/** WindowAnchorTracker 运行时辅助：附着准备、窗口写入、快照通知与容错取值（外提守 260 行预警） */
import type { AnchorBudgetProposal, DipRect } from '../window-anchor-types';
import type {
  WindowAnchorAttachInput,
  WindowAnchorSnapshot,
  WindowAnchorTrackerDeps,
  WindowAnchorTrackWindow,
} from './contracts';
import { prepareAnchorAttach, type AttachPrepareResult } from './tracker-helpers';

export const DEFAULT_IDENTITY_RECHECK_MS = 500;
export const HEARTBEAT_MS = 500;

export function prepareAttachForTracker(
  deps: WindowAnchorTrackerDeps,
  budget: AnchorBudgetProposal,
  monitorVersion: number,
  input: WindowAnchorAttachInput,
  ownPid: number,
): { size: { width: number; height: number }; prepared: AttachPrepareResult } {
  const size = deps.getFixedSize();
  const prepared = prepareAnchorAttach(
    {
      hwnd: input.hwnd,
      ...(input.edge ? { edge: input.edge } : {}),
      ...(input.preferredOffsetDip ? { preferredOffsetDip: input.preferredOffsetDip } : {}),
    },
    {
      ownPid,
      size: { width: size.width, height: size.height },
      budget,
      monitorVersion,
      probeWindow: deps.probeWindow,
      resolveMonitor: deps.resolveMonitor,
      ...(deps.exclusionZonesDip ? { exclusionZonesDip: deps.exclusionZonesDip } : {}),
    },
  );
  return { size, prepared };
}

export function writeAnchorBounds(
  deps: WindowAnchorTrackerDeps,
  win: WindowAnchorTrackWindow | null,
  motionId: string | null,
  bounds: DipRect,
): boolean {
  if (!win || win.isDestroyed()) return false;
  try {
    if (deps.applyBounds && motionId) {
      return deps.applyBounds(win, motionId, bounds);
    }
    if (win.setBounds) win.setBounds(bounds);
    else if (win.setPosition) win.setPosition(bounds.x, bounds.y);
    else return false;
    return true;
  } catch {
    return false;
  }
}

export function emitAnchorState(deps: WindowAnchorTrackerDeps, snapshot: WindowAnchorSnapshot): void {
  try { deps.onStateChange?.(snapshot); } catch { /* 诊断回调失败不影响锚点状态机 */ }
}

/** 暂停判定失败按保守策略暂停，避免在未知环境下继续移动。 */
export function shouldPauseTracker(deps: WindowAnchorTrackerDeps): boolean {
  try { return deps.shouldPause?.() === true; } catch { return true; }
}

export function resolveTrackerPid(deps: WindowAnchorTrackerDeps): number {
  return deps.getOwnPid?.() ?? process.pid;
}

export function resolveTrackerNow(deps: WindowAnchorTrackerDeps): number {
  return deps.now?.() ?? Date.now();
}
