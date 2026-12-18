import type { SpatialTarget, UiaElement, WindowInfo } from '@wbfm/shared/schemas';

/** v7.9：只读观察候选；不调用 focus/click/type/open，也不生成写授权。 */
export type WindowObservationPlan =
  | { status: 'unique'; window: WindowInfo; candidates: WindowInfo[] }
  | { status: 'needs_confirmation'; reason: 'ambiguous-title'; candidates: WindowInfo[] }
  | { status: 'unavailable'; reason: 'empty'; candidates: WindowInfo[] };

export function selectObservationWindow(windows: readonly WindowInfo[], titleQuery: string): WindowObservationPlan {
  const query = titleQuery.trim().toLocaleLowerCase();
  if (!query) return { status: 'unavailable', reason: 'empty', candidates: [] };
  const candidates = windows.filter((win) => win.title.toLocaleLowerCase().includes(query));
  if (candidates.length === 1) return { status: 'unique', window: candidates[0]!, candidates };
  return candidates.length === 0
    ? { status: 'unavailable', reason: 'empty', candidates }
    : { status: 'needs_confirmation', reason: 'ambiguous-title', candidates };
}

/**
 * 窗口本身只能作为 window/folder 级观察目标，不能冒充其中按钮的可点击中心。
 * 缺少 HWND/PID provider 身份或有效 spatialRect 时返回 unlocated。
 */
export type UiaObservationPlan =
  | { status: 'unique'; element: UiaElement }
  | { status: 'needs_confirmation'; reason: 'ambiguous-name' | 'result-truncated'; candidates: UiaElement[] }
  | { status: 'unavailable'; reason: 'empty' | 'invalid-query' | 'identity-missing' | 'rect-unverified'; candidates: UiaElement[] };

const UIA_KINDS: Record<string, SpatialTarget['kind']> = {
  button: 'button', checkbox: 'button', radiobutton: 'button', hyperlink: 'link', link: 'link',
  edit: 'text', text: 'text', document: 'text', pane: 'window', window: 'window',
  listitem: 'file', menuitem: 'point', tabitem: 'point',
};

export function uiaTargetKind(controlType: string): SpatialTarget['kind'] {
  return UIA_KINDS[controlType.trim().toLocaleLowerCase()] ?? 'point';
}

export function selectUiaObservationElement(
  elements: readonly UiaElement[],
  query: { name?: string; controlType?: string; totalNodes?: number; truncated?: boolean },
): UiaObservationPlan {
  if ((query.name !== undefined && !query.name.trim()) ||
      (query.controlType !== undefined && !query.controlType.trim())) {
    return { status: 'unavailable', reason: 'invalid-query', candidates: [] };
  }
  const name = query.name?.trim().toLocaleLowerCase();
  const controlType = query.controlType?.trim().toLocaleLowerCase();
  const matches = elements.filter((element) =>
    (!name || element.name.toLocaleLowerCase() === name) &&
    (!controlType || element.controlType.toLocaleLowerCase() === controlType));
  if (matches.length !== 1) {
    return matches.length > 1
      ? { status: 'needs_confirmation', reason: 'ambiguous-name', candidates: matches }
      : { status: 'unavailable', reason: 'empty', candidates: matches };
  }
  const element = matches[0]!;
  // 新响应带显式 truncated 标志（totalNodes 含被过滤的离屏/零矩形节点，不能直接与元素数比较）；
  // 旧响应缺省时保留 totalNodes > elements.length 的兼容推断。
  const truncated = query.truncated === true ||
    (query.truncated === undefined && query.totalNodes !== undefined && query.totalNodes > elements.length);
  if (truncated) {
    return { status: 'needs_confirmation', reason: 'result-truncated', candidates: [element] };
  }
  if (!element.windowHandle || !Number.isSafeInteger(element.processId) ||
      (element.processId ?? 0) <= 0 || !element.runtimeId) {
    return { status: 'unavailable', reason: 'identity-missing', candidates: [element] };
  }
  if (!element.spatialRect || element.spatialRect.space === 'image') {
    return { status: 'unavailable', reason: 'rect-unverified', candidates: [element] };
  }
  return { status: 'unique', element };
}

export function uiaElementObservationTarget(
  element: UiaElement,
  input: {
    targetId: string; generation: number; now: number; ttlMs?: number;
    verificationState?: 'verified' | 'unverified'; confidence?: number;
  },
): SpatialTarget | null {
  if (!element.windowHandle || !Number.isSafeInteger(element.processId) ||
      (element.processId ?? 0) <= 0 || !element.runtimeId || !element.spatialRect ||
      element.spatialRect.space === 'image') return null;
  return {
    targetId: input.targetId, observationGeneration: input.generation,
    providerIdentity: { provider: 'uia', windowHandle: element.windowHandle,
      processId: element.processId!, uiaPath: element.runtimeId },
    kind: uiaTargetKind(element.controlType), verificationState: input.verificationState ?? 'verified',
    actionable: false, confidence: input.confidence ?? 0.8,
    targetRect: element.spatialRect, approachAnchor: null,
    observedAt: input.now, expiresAt: input.now + (input.ttlMs ?? 10_000),
  };
}

export function windowObservationTarget(
  win: WindowInfo,
  input: {
    targetId: string; generation: number; now: number; ttlMs?: number; processId?: number;
    verificationState?: 'verified' | 'unverified'; confidence?: number;
  },
): SpatialTarget | null {
  const rect = win.spatialRect;
  const pid = input.processId;
  if (!rect || rect.space === 'image' || !Number.isSafeInteger(pid) || (pid ?? 0) <= 0) return null;
  const expiresAt = input.now + (input.ttlMs ?? 10_000);
  return {
    targetId: input.targetId,
    observationGeneration: input.generation,
    providerIdentity: { provider: 'uia', windowHandle: win.handle, processId: pid!, uiaPath: 'window' },
    kind: 'window', verificationState: input.verificationState ?? 'verified', actionable: false,
    confidence: input.confidence ?? 0.8, targetRect: rect, approachAnchor: null,
    observedAt: input.now, expiresAt,
  };
}
