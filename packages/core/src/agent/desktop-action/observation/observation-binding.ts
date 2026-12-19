import { normalizeDesktopAction, type SpatialTarget } from '@wbfm/shared/schemas';
import type {
  DesktopObservedTargetBinding,
  DesktopObservationPayload,
} from '../../../computer/browser-observation/types';

/**
 * v7.10 Task 4：观察→目标绑定（服务端，模型不可注入）。
 * - 只从真实只读观察结果（desktop_observe / browser_observe）提取已登记 SpatialTarget；
 * - 后续桌面写动作必须通过“参数↔目标”绑定（坐标落在目标矩形内 / 句柄或标题一致 /
 *   DOM 文本唯一命中 / 最近观察的 UIA 文本元素），绑定失败保持 fail-closed（无 desktopTarget）；
 * - 绑定时不写 registry、不重放写操作、不修改目标 TTL。
 */

export interface DesktopObservationSnapshot {
  entries: DesktopObservedTargetBinding[];
  observedAt: number;
}

export interface DerivedDesktopTarget {
  targetId: string;
  generation: number;
  source: string;
  providerIdentity: Readonly<Record<string, unknown>>;
}

const MAX_ENTRIES = 64;

function isBinding(value: unknown): value is DesktopObservedTargetBinding {
  if (!value || typeof value !== 'object') return false;
  const binding = value as Partial<DesktopObservedTargetBinding>;
  const target = binding.target as Partial<SpatialTarget> | undefined;
  return Boolean(
    target &&
      typeof target.targetId === 'string' &&
      target.targetId.length > 0 &&
      typeof target.observationGeneration === 'number' &&
      Number.isSafeInteger(target.observationGeneration) &&
      target.observationGeneration >= 0 &&
      target.providerIdentity &&
      typeof target.providerIdentity === 'object' &&
      typeof target.expiresAt === 'number',
  );
}

/** 从 ToolResult.desktopObservation 生成快照；非法条目丢弃，最多保留最近 64 条（新条目在前） */
export function snapshotFromDesktopObservation(
  payload: DesktopObservationPayload | null | undefined,
  observedAt: number,
): DesktopObservationSnapshot | null {
  if (!payload || !Array.isArray(payload.targets)) return null;
  const valid = payload.targets.filter(isBinding);
  if (valid.length === 0) return null;
  return { entries: valid.slice(0, MAX_ENTRIES), observedAt };
}

/** 将新观察合并进已有快照（同一 targetId 旧条目被替换；最新在前） */
export function mergeDesktopObservation(
  previous: DesktopObservationSnapshot | null,
  next: DesktopObservationSnapshot | null,
): DesktopObservationSnapshot | null {
  if (!next) return previous;
  if (!previous) return next;
  const seen = new Set(next.entries.map((entry) => entry.target.targetId));
  const rest = previous.entries.filter((entry) => !seen.has(entry.target.targetId));
  return {
    entries: [...next.entries, ...rest].slice(0, MAX_ENTRIES),
    observedAt: next.observedAt,
  };
}

function toDerived(binding: DesktopObservedTargetBinding): DerivedDesktopTarget {
  const target = binding.target;
  return {
    targetId: target.targetId,
    generation: target.observationGeneration,
    source: target.providerIdentity.provider,
    providerIdentity: target.providerIdentity,
  };
}

function pointInside(
  point: { x: number; y: number },
  rect: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

function pickMostRecent(candidates: DesktopObservedTargetBinding[]): DesktopObservedTargetBinding | null {
  return candidates.length > 0 ? candidates[0]! : null;
}

function deriveCoordinateTarget(
  entries: DesktopObservedTargetBinding[],
  args: Record<string, unknown>,
): DesktopObservedTargetBinding | null {
  const x = args.x;
  const y = args.y;
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const matches = entries.filter((entry) => {
    const rect = entry.target.targetRect;
    // 仅绑定物理全局坐标矩形（nut-js 输入坐标约定）；dipGlobal/image 不猜测换算
    return rect !== null && rect.space === 'physicalGlobal' && pointInside({ x, y }, rect);
  });
  if (matches.length === 0) return null;
  // 取面积最小的包含目标（元素优先于其所在窗口）；面积相同取最近观察
  let best = matches[0]!;
  for (const candidate of matches.slice(1)) {
    const bestRect = best.target.targetRect!;
    const rect = candidate.target.targetRect!;
    if (rect.width * rect.height < bestRect.width * bestRect.height) best = candidate;
  }
  return best;
}

function deriveWindowFocusTarget(
  entries: DesktopObservedTargetBinding[],
  args: Record<string, unknown>,
): DesktopObservedTargetBinding | null {
  const handle = typeof args.handle === 'string' ? args.handle : undefined;
  const title = typeof args.title === 'string' ? args.title : undefined;
  if (!handle && !title) return null;
  const windows = entries.filter((entry) => {
    const identity = entry.target.providerIdentity;
    return identity.provider === 'uia' && entry.uiaPath === 'window';
  });
  const byHandle = handle
    ? windows.filter(
        (entry) =>
          entry.windowHandle === handle ||
          (entry.target.providerIdentity.provider === 'uia' &&
            entry.target.providerIdentity.windowHandle === handle),
      )
    : windows;
  if (handle && byHandle.length === 0) return null;
  if (!title) return byHandle.length === 1 ? byHandle[0]! : null;
  const exact = byHandle.filter((entry) => entry.label === title);
  if (exact.length === 1) return exact[0]!;
  if (exact.length > 1) return null;
  const partial = byHandle.filter((entry) => entry.label?.includes(title) === true);
  return partial.length === 1 ? partial[0]! : null;
}

function deriveKeyboardTarget(
  entries: DesktopObservedTargetBinding[],
): DesktopObservedTargetBinding | null {
  const uiaElements = entries.filter((entry) => {
    const identity = entry.target.providerIdentity;
    return identity.provider === 'uia' && entry.uiaPath !== 'window';
  });
  const text = uiaElements.filter((entry) => entry.target.kind === 'text');
  return pickMostRecent(text.length > 0 ? text : uiaElements);
}

function deriveBrowserTarget(
  entries: DesktopObservedTargetBinding[],
  args: Record<string, unknown>,
): DesktopObservedTargetBinding | null {
  const runId = typeof args.runId === 'string' ? args.runId : null;
  if (!runId) return null;
  const text = typeof args.text === 'string' && args.text.trim().length > 0 ? args.text : null;
  // selector 无法与元素观察结果可靠对应：不猜测，保持 fail-closed
  if (!text) return null;
  const scoped = entries.filter((entry) => {
    const identity = entry.target.providerIdentity;
    return (
      identity.provider === 'browser-dom' &&
      identity.runId === runId &&
      entry.target.verificationState === 'verified'
    );
  });
  const exact = scoped.filter((entry) => entry.label === text);
  if (exact.length === 1) return exact[0]!;
  if (exact.length > 1) return null;
  const fuzzy = scoped.filter(
    (entry) =>
      entry.label?.includes(text) === true || entry.textSummary?.includes(text) === true,
  );
  return fuzzy.length === 1 ? fuzzy[0]! : null;
}

export interface DeriveDesktopTargetInput {
  toolName: string;
  rawArgs: unknown;
  runId: string;
  observation: DesktopObservationSnapshot | null;
  now?: number;
}

/**
 * 根据最近观察快照与当前动作参数派生服务端 desktopTarget。
 * 返回 null 表示无法证明参数与观察目标一致 → 调用方不得注入目标（下游按 fail-closed 处理）。
 */
export function deriveDesktopTargetFromObservation(
  input: DeriveDesktopTargetInput,
): DerivedDesktopTarget | null {
  const observation = input.observation;
  if (!observation || observation.entries.length === 0) return null;
  const now = input.now ?? Date.now();
  const usesRunId = input.toolName.startsWith('browser_');
  const normalized = normalizeDesktopAction(
    input.toolName,
    input.rawArgs ?? {},
    usesRunId ? { runId: input.runId } : null,
  );
  if (!normalized.ok || normalized.access !== 'write') return null;
  const args = normalized.normalized as Record<string, unknown>;
  const entries = observation.entries.filter(
    (entry) =>
      entry.target.expiresAt > now &&
      entry.target.verificationState === 'verified',
  );
  if (entries.length === 0) return null;

  let selected: DesktopObservedTargetBinding | null = null;
  switch (normalized.toolName) {
    case 'mouse_click':
    case 'mouse_move':
      selected = deriveCoordinateTarget(entries, args);
      break;
    case 'window_focus':
      selected = deriveWindowFocusTarget(entries, args);
      break;
    case 'keyboard_type':
    case 'keyboard_press':
      selected = deriveKeyboardTarget(entries);
      break;
    case 'browser_click':
    case 'browser_type':
      selected = deriveBrowserTarget(entries, args);
      break;
    default:
      selected = null;
      break;
  }
  return selected ? toDerived(selected) : null;
}
