import type { SpatialRect, SpatialTarget, UiaElement, WindowInfo } from '@wbfm/shared/schemas';

/** v7.9 Task 2：只读观察区域条件；仅比较同坐标空间的 spatialRect，不做 DIP/物理换算。 */
export interface ObservationArea {
  x: number;
  y: number;
  width: number;
  height: number;
  space: 'dipGlobal' | 'physicalGlobal';
  displayId?: string;
  geometryVersion?: number;
}

const AREA_KEYS = new Set(['x', 'y', 'width', 'height', 'space', 'displayId', 'geometryVersion']);

export function isObservationArea(value: unknown): value is ObservationArea {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const area = value as Record<string, unknown>;
  if (Object.keys(area).some((key) => !AREA_KEYS.has(key))) return false;
  const finite = (part: unknown): part is number => typeof part === 'number' && Number.isFinite(part);
  if (![area.x, area.y, area.width, area.height].every(finite)) return false;
  if ((area.width as number) <= 0 || (area.height as number) <= 0) return false;
  if (area.space !== 'dipGlobal' && area.space !== 'physicalGlobal') return false;
  if (area.displayId !== undefined &&
      (typeof area.displayId !== 'string' || !area.displayId || area.displayId.length > 160 ||
       area.displayId !== area.displayId.trim())) return false;
  if (area.geometryVersion !== undefined &&
      (typeof area.geometryVersion !== 'number' || !Number.isSafeInteger(area.geometryVersion) ||
       (area.geometryVersion as number) < 0)) return false;
  return true;
}

/** 矩形必须存在、非 image、同坐标空间、显示/几何匹配（如提供）且严格相交（边贴边不算）。 */
export function spatialRectInArea(rect: SpatialRect | null | undefined, area: ObservationArea): boolean {
  if (!rect || rect.space === 'image' || rect.space !== area.space) return false;
  if (area.displayId !== undefined && rect.displayId !== area.displayId) return false;
  if (area.geometryVersion !== undefined && rect.geometryVersion !== area.geometryVersion) return false;
  return rect.x < area.x + area.width && area.x < rect.x + rect.width &&
    rect.y < area.y + area.height && area.y < rect.y + rect.height;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareHandle(a: string, b: string): number {
  if (/^\d{1,15}$/.test(a) && /^\d{1,15}$/.test(b)) {
    const diff = Number(a) - Number(b);
    if (diff !== 0) return diff;
  }
  return compareText(a, b);
}

/** 同名窗口候选确定性排序：前台优先，其次 rect y/x，最后句柄。 */
function compareWindows(a: WindowInfo, b: WindowInfo): number {
  if (a.isForeground !== b.isForeground) return a.isForeground ? -1 : 1;
  return (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x) || compareHandle(a.handle, b.handle);
}

/** 同名 UIA 候选确定性排序：rect y、x，最后 runtimeId。 */
function compareUiaElements(a: UiaElement, b: UiaElement): number {
  return (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x) ||
    compareText(a.runtimeId ?? '', b.runtimeId ?? '');
}

/** v7.9：只读观察候选；不调用 focus/click/type/open，也不生成写授权。 */
export type WindowObservationPlan =
  | { status: 'unique'; window: WindowInfo; candidates: WindowInfo[] }
  | { status: 'needs_confirmation'; reason: 'ambiguous-title'; candidates: WindowInfo[] }
  | { status: 'unavailable'; reason: 'empty' | 'invalid-query' | 'outside-area'; candidates: WindowInfo[] };

export function selectObservationWindow(
  windows: readonly WindowInfo[],
  titleQuery: string,
  area?: ObservationArea,
): WindowObservationPlan {
  if (area !== undefined && !isObservationArea(area)) {
    return { status: 'unavailable', reason: 'invalid-query', candidates: [] };
  }
  const query = titleQuery.trim().toLocaleLowerCase();
  if (!query) return { status: 'unavailable', reason: 'empty', candidates: [] };
  const byTitle = windows.filter((win) => win.title.toLocaleLowerCase().includes(query));
  if (byTitle.length === 0) return { status: 'unavailable', reason: 'empty', candidates: [] };
  const matched = area === undefined
    ? byTitle
    : byTitle.filter((win) => spatialRectInArea(win.spatialRect, area));
  if (matched.length === 0) return { status: 'unavailable', reason: 'outside-area', candidates: [] };
  const candidates = [...matched].sort(compareWindows);
  return candidates.length === 1
    ? { status: 'unique', window: candidates[0]!, candidates }
    : { status: 'needs_confirmation', reason: 'ambiguous-title', candidates };
}

/**
 * 窗口本身只能作为 window/folder 级观察目标，不能冒充其中按钮的可点击中心。
 * 缺少 HWND/PID provider 身份或有效 spatialRect 时返回 unlocated。
 */
export type UiaObservationPlan =
  | { status: 'unique'; element: UiaElement }
  | { status: 'needs_confirmation'; reason: 'ambiguous-name' | 'result-truncated'; candidates: UiaElement[] }
  | {
      status: 'unavailable';
      reason:
        | 'empty' | 'invalid-query' | 'identity-missing' | 'rect-unverified' | 'outside-area'
        | 'custom-drawn' | 'offscreen' | 'virtualized';
      candidates: UiaElement[];
    };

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
  query: {
    name?: string; controlType?: string; totalNodes?: number; truncated?: boolean;
    area?: ObservationArea; customDrawn?: boolean; offscreenNodes?: number; virtualizedNodes?: number;
  },
): UiaObservationPlan {
  if ((query.name !== undefined && !query.name.trim()) ||
      (query.controlType !== undefined && !query.controlType.trim()) ||
      (query.area !== undefined && !isObservationArea(query.area)) ||
      (query.customDrawn !== undefined && typeof query.customDrawn !== 'boolean') ||
      (query.offscreenNodes !== undefined &&
        (!Number.isSafeInteger(query.offscreenNodes) || query.offscreenNodes < 0)) ||
      (query.virtualizedNodes !== undefined &&
        (!Number.isSafeInteger(query.virtualizedNodes) || query.virtualizedNodes < 0))) {
    return { status: 'unavailable', reason: 'invalid-query', candidates: [] };
  }
  // 自绘 UI 的 UIA 树不具备可信语义控件：整窗不可用，绝不把容器矩形当控件目标。
  // desktop 侧仅把 Pane/Custom/Window/Group 视为非语义容器；Document 视为语义节点，
  // 仅暴露单个 Document/Pane 的普通文档窗口不会因此被整窗误判为自绘。
  if (query.customDrawn === true) {
    return { status: 'unavailable', reason: 'custom-drawn', candidates: [] };
  }
  const name = query.name?.trim().toLocaleLowerCase();
  const controlType = query.controlType?.trim().toLocaleLowerCase();
  const byName = elements.filter((element) =>
    (!name || element.name.toLocaleLowerCase() === name) &&
    (!controlType || element.controlType.toLocaleLowerCase() === controlType));
  if (byName.length === 0) {
    if ((query.virtualizedNodes ?? 0) > 0) return { status: 'unavailable', reason: 'virtualized', candidates: [] };
    if ((query.offscreenNodes ?? 0) > 0) return { status: 'unavailable', reason: 'offscreen', candidates: [] };
    return { status: 'unavailable', reason: 'empty', candidates: [] };
  }
  // 离屏/虚拟化占位项没有可信矩形：若只命中这类节点，返回不可用而不是把它当唯一目标。
  const usable = byName.filter((element) => element.isOffscreen !== true && element.virtualized !== true);
  if (usable.length === 0) {
    const reason = byName.some((element) => element.virtualized === true) ? 'virtualized' : 'offscreen';
    return { status: 'unavailable', reason, candidates: [] };
  }
  const matched = query.area === undefined
    ? usable
    : usable.filter((element) => spatialRectInArea(element.spatialRect, query.area!));
  if (matched.length === 0) return { status: 'unavailable', reason: 'outside-area', candidates: [] };
  const matches = [...matched].sort(compareUiaElements);
  if (matches.length > 1) {
    return { status: 'needs_confirmation', reason: 'ambiguous-name', candidates: matches };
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
