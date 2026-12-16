import type { SpatialTarget, WindowInfo } from '@wbfm/shared/schemas';

/** v7.9：只读观察候选；不调用 focus/click/type/open，也不生成写授权。 */
export type WindowObservationPlan =
  | { status: 'unique'; window: WindowInfo; candidates: WindowInfo[] }
  | { status: 'needs_confirmation'; candidates: WindowInfo[] }
  | { status: 'unavailable'; reason: 'empty' | 'ambiguous-title'; candidates: WindowInfo[] };

export function selectObservationWindow(windows: readonly WindowInfo[], titleQuery: string): WindowObservationPlan {
  const query = titleQuery.trim().toLocaleLowerCase();
  if (!query) return { status: 'unavailable', reason: 'empty', candidates: [] };
  const candidates = windows.filter((win) => win.title.toLocaleLowerCase().includes(query));
  if (candidates.length === 1) return { status: 'unique', window: candidates[0]!, candidates };
  return {
    status: candidates.length === 0 ? 'unavailable' : 'needs_confirmation',
    reason: candidates.length === 0 ? 'empty' : 'ambiguous-title',
    candidates,
  } as WindowObservationPlan;
}

/**
 * 窗口本身只能作为 window/folder 级观察目标，不能冒充其中按钮的可点击中心。
 * 缺少 HWND/PID provider 身份或有效 spatialRect 时返回 unlocated。
 */
export function windowObservationTarget(
  win: WindowInfo,
  input: { targetId: string; generation: number; now: number; ttlMs?: number; processId?: number },
): SpatialTarget | null {
  const rect = win.spatialRect;
  const pid = input.processId;
  if (!rect || rect.space === 'image' || !Number.isSafeInteger(pid) || (pid ?? 0) <= 0) return null;
  const expiresAt = input.now + (input.ttlMs ?? 10_000);
  return {
    targetId: input.targetId,
    observationGeneration: input.generation,
    providerIdentity: { provider: 'uia', windowHandle: win.handle, processId: pid!, uiaPath: 'window' },
    kind: 'window', verificationState: 'verified', actionable: false, confidence: 0.8,
    targetRect: rect, approachAnchor: null, observedAt: input.now, expiresAt,
  };
}
