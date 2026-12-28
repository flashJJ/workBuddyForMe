/**
 * v7.9 Task 6：approach 事件 → 全屏桌面目标框的旁路桥接。
 * 仅在活跃会话的指示相位，按真实 DisplayGeometry 快照解析目标显示器 bounds 与目标 DIP 矩形，
 * 只把纯几何与色调交给 TargetHighlightOverlay；不改变 coordinator 状态机与渲染层载荷，
 * 不透传标题/文本/路径/句柄/PID 等隐私字段，任何异常只记录并 fail-closed 隐藏。
 */
import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import type { PetApproachEvent } from '@wbfm/shared/pet';
import type { TargetHighlightRectDip, TargetHighlightState, TargetHighlightTone } from './target-highlight-contract';
import { createTargetHighlightOverlay, type TargetHighlightOverlay } from './target-highlight-overlay';

const INDICATING_PHASES: ReadonlySet<string> = new Set(['looking', 'arrived', 'indicating']);
/** 与 web 指示契约 INDICATOR_LOW_CONFIDENCE 同口径（不跨 app 引用）。 */
export const APPROACH_OVERLAY_LOW_CONFIDENCE = 0.6;
/** 目标高亮边框/光晕/角标/边缘标记会向目标矩形外溢，观察采集遮罩需覆盖该安全边距 */
export const TARGET_HIGHLIGHT_MASK_MARGIN_DIP = 24;

export function expandTargetHighlightMaskRect(rect: TargetHighlightRectDip): TargetHighlightRectDip {
  const margin = TARGET_HIGHLIGHT_MASK_MARGIN_DIP;
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    width: rect.width + margin * 2,
    height: rect.height + margin * 2,
  };
}

interface ApproachOverlayBridgeDeps {
  /** 测试注入；缺省首次显示时创建真实透明窗口控制器 */
  overlay?: TargetHighlightOverlay | null;
  createOverlay?: () => TargetHighlightOverlay;
  getDisplayGeometry: () => DisplayGeometrySnapshot | null;
  log?: (message: string, error: unknown) => void;
}

export interface ApproachOverlayBridge {
  /** 旁路消费一条主进程 approach 事件；返回是否成功把显示状态交给 overlay（隐藏/清空为 true）。 */
  sync(event: PetApproachEvent | null): boolean;
  /** 隐藏目标框（窗口关闭/换模型/几何变化/会话重置），保留 overlay 与代际记录。 */
  clear(): void;
  /** 关闭并释放目标框（应用退出/销毁）。 */
  close(): void;
  isVisible(): boolean;
  /** v7.67 M2：当前可见目标框矩形（全局 DIP；观察采集遮罩用，不暴露整屏 overlay 窗口） */
  getMaskRect(): TargetHighlightRectDip | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function toRect(raw: unknown): TargetHighlightRectDip | null {
  if (!isRecord(raw)) return null;
  const { x, y, width, height } = raw;
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return null;
  if (!(width > 0) || !(height > 0)) return null;
  return { x, y, width, height };
}

function resolveTone(target: Record<string, unknown>, candidates: unknown): TargetHighlightTone {
  const list = Array.isArray(candidates) ? candidates : [];
  const confidence = finite(target.confidence) ? target.confidence : 0;
  const needsConfirmation = target.verificationState !== 'verified';
  if (list.length > 1 || needsConfirmation || confidence < APPROACH_OVERLAY_LOW_CONFIDENCE) {
    return 'uncertain';
  }
  return 'default';
}

/**
 * 纯函数：把已校验的 approach 事件与显示几何映射为严格目标框状态。
 * 非指示相位/无活跃会话/目标或显示几何缺失、不匹配/非 dipGlobal 一致绑定一律返回 null（不猜坐标）。
 */
export function resolveApproachOverlayState(
  event: PetApproachEvent | null | undefined,
  geometry: DisplayGeometrySnapshot | null | undefined,
): TargetHighlightState | null {
  try {
    if (!isRecord(event) || !isRecord(geometry)) return null;
    if (!isRecord(event.display)) return null;
    if (!isRecord(event.snapshot)) return null;
    const snapshot = event.snapshot as Record<string, unknown>;
    if (typeof snapshot.phase !== 'string' || !INDICATING_PHASES.has(snapshot.phase)) return null;
    if (typeof snapshot.sessionId !== 'string' || !snapshot.sessionId.trim()) return null;

    const display = event.display as Record<string, unknown>;
    const displayId = display.displayId;
    const displayVersion = display.geometryVersion;
    const displayScale = display.scaleFactor;
    if (typeof displayId !== 'string' || !displayId.trim()) return null;
    if (!Number.isInteger(displayVersion) || (displayVersion as number) < 0) return null;
    if (!finite(displayScale) || displayScale <= 0) return null;
    if (!finite(event.geometryVersion) || event.geometryVersion !== displayVersion) return null;
    if (!finite(geometry.geometryVersion) || geometry.geometryVersion !== displayVersion) return null;

    const target = snapshot.target;
    if (!isRecord(target)) return null;
    if (target.verificationState === 'stale' || target.verificationState === 'unlocated') return null;
    const rawRect = target.targetRect;
    if (!isRecord(rawRect) || rawRect.space !== 'dipGlobal') return null;
    if (rawRect.displayId !== displayId ||
        rawRect.geometryVersion !== displayVersion ||
        rawRect.scaleFactor !== displayScale) return null;
    const targetRectDip = toRect(rawRect);
    if (!targetRectDip) return null;

    const displays = geometry.displays;
    if (!Array.isArray(displays)) return null;
    const matched = displays.find((item) =>
      isRecord(item) &&
      item.displayId === displayId &&
      item.geometryVersion === displayVersion &&
      item.scaleFactor === displayScale);
    if (!matched) return null;
    const displayBoundsDip = toRect((matched as Record<string, unknown>).boundsDip);
    if (!displayBoundsDip) return null;

    return {
      displayBoundsDip,
      targetRectDip,
      tone: resolveTone(target, event.candidates),
    };
  } catch {
    return null;
  }
}

export function createApproachOverlayBridge(deps: ApproachOverlayBridgeDeps): ApproachOverlayBridge {
  const log = deps.log ?? ((message: string, error: unknown) => console.error(message, error));
  let overlay: TargetHighlightOverlay | null = deps.overlay ?? null;
  let lastWindowGeneration: number | null = null;
  let lastGeneration: number | null = null;
  let maskRect: TargetHighlightRectDip | null = null;

  const report = (error: unknown): void => {
    try {
      log('[wbfm] approach 目标框桥接降级:', error);
    } catch {
      // 日志失败不得外抛
    }
  };

  const ensureOverlay = (): TargetHighlightOverlay | null => {
    if (overlay) return overlay;
    try {
      overlay = deps.createOverlay ? deps.createOverlay() : createTargetHighlightOverlay();
      return overlay;
    } catch (error) {
      report(error);
      return null;
    }
  };

  const applyNull = (): boolean => {
    maskRect = null;
    if (!overlay) return true;
    try {
      return overlay.update(null) !== false;
    } catch (error) {
      report(error);
      return false;
    }
  };

  const applyState = (state: TargetHighlightState): boolean => {
    try {
      const target = ensureOverlay();
      if (!target) return false;
      const ok = target.update(state) === true;
      maskRect = ok ? expandTargetHighlightMaskRect(state.targetRectDip) : null;
      return ok;
    } catch (error) {
      maskRect = null;
      report(error);
      return false;
    }
  };

  const clear = (): void => {
    maskRect = null;
    const current = overlay;
    if (!current) return;
    try {
      current.clear();
    } catch (error) {
      report(error);
    }
  };

  const close = (): void => {
    lastWindowGeneration = null;
    lastGeneration = null;
    maskRect = null;
    const current = overlay;
    if (!current) return;
    try {
      current.close();
    } catch (error) {
      report(error);
    }
  };

  const sync = (event: PetApproachEvent | null): boolean => {
    try {
      if (!isRecord(event)) {
        applyNull();
        return false;
      }
      const windowGeneration = event.windowGeneration;
      const generation = event.generation;
      if (!Number.isInteger(windowGeneration) || windowGeneration < 0 ||
          !Number.isInteger(generation) || generation < 0) {
        applyNull();
        return false;
      }
      if (lastWindowGeneration !== null) {
        if (windowGeneration < lastWindowGeneration) {
          applyNull();
          return false;
        }
        if (windowGeneration === lastWindowGeneration &&
            lastGeneration !== null && generation < lastGeneration) {
          applyNull();
          return false;
        }
        if (windowGeneration > lastWindowGeneration) lastGeneration = null;
      }
      lastWindowGeneration = windowGeneration;
      lastGeneration = generation;

      let geometry: DisplayGeometrySnapshot | null = null;
      try {
        geometry = deps.getDisplayGeometry() ?? null;
      } catch (error) {
        report(error);
        geometry = null;
      }
      const state = resolveApproachOverlayState(event, geometry);
      if (!state) {
        applyNull();
        return true;
      }
      return applyState(state);
    } catch (error) {
      report(error);
      applyNull();
      return false;
    }
  };

  return {
    sync,
    clear,
    close,
    isVisible(): boolean {
      if (!overlay) return false;
      try {
        return overlay.isVisible() === true;
      } catch (error) {
        report(error);
        return false;
      }
    },
    getMaskRect(): TargetHighlightRectDip | null {
      if (!overlay || !maskRect) return null;
      try {
        return overlay.isVisible() ? { ...maskRect } : null;
      } catch (error) {
        report(error);
        return null;
      }
    },
  };
}
