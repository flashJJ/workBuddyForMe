/**
 * v7.9 Task 6：全屏桌面目标框的严格状态契约与纯几何裁剪。
 * 只接受 displayBoundsDip / targetRectDip / tone 三个字段；任何标题、文本、路径、句柄、PID 等额外字段都拒绝。
 * 坐标全部为 DIP；矩形必须有限且宽高为正；目标矩形裁剪到显示器 bounds，完全越界则隐藏。
 */

export interface TargetHighlightRectDip {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type TargetHighlightTone = 'default' | 'uncertain';

export interface TargetHighlightState {
  displayBoundsDip: TargetHighlightRectDip;
  targetRectDip: TargetHighlightRectDip;
  tone?: TargetHighlightTone;
}

/** 相对目标显示器左上角的窗口本地矩形（DIP）。 */
export interface TargetHighlightLocalRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TargetHighlightEdgeFlags {
  left: boolean;
  top: boolean;
  right: boolean;
  bottom: boolean;
}

export interface TargetHighlightVisibleView {
  targetRect: TargetHighlightLocalRect;
  tone: TargetHighlightTone;
  clipped: TargetHighlightEdgeFlags;
}

export type TargetHighlightResolution =
  | { status: 'invalid' }
  | { status: 'hidden'; displayBoundsDip: TargetHighlightRectDip }
  | { status: 'visible'; displayBoundsDip: TargetHighlightRectDip; view: TargetHighlightVisibleView };

const MAX_COORD_DIP = 1_000_000;
const MAX_SIZE_DIP = 100_000;
const RECT_KEYS = new Set(['x', 'y', 'width', 'height']);
const STATE_KEYS = new Set(['displayBoundsDip', 'targetRectDip', 'tone']);
const INVALID: TargetHighlightResolution = { status: 'invalid' };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const finiteInRange = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORD_DIP;

const positiveSize = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_SIZE_DIP;

const hasSymbolKeys = (value: object): boolean => {
  try {
    return Object.getOwnPropertySymbols(value).length > 0;
  } catch {
    return true;
  }
};

function parseRect(raw: unknown): TargetHighlightRectDip | null {
  if (!isRecord(raw) || hasSymbolKeys(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length !== RECT_KEYS.size || keys.some((key) => !RECT_KEYS.has(key))) return null;
  const { x, y, width, height } = raw;
  if (!finiteInRange(x) || !finiteInRange(y)) return null;
  if (!positiveSize(width) || !positiveSize(height)) return null;
  return { x, y, width, height };
}

/** 显示器 DIP bounds 归一化为整数像素；不足 1px 视为非法。 */
function normalizeDisplayBounds(rect: TargetHighlightRectDip): TargetHighlightRectDip | null {
  const display: TargetHighlightRectDip = {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
  if (!Number.isFinite(display.x) || !Number.isFinite(display.y)) return null;
  if (display.width < 1 || display.height < 1) return null;
  if (Math.abs(display.x) > MAX_COORD_DIP || Math.abs(display.y) > MAX_COORD_DIP) return null;
  if (display.width > MAX_SIZE_DIP || display.height > MAX_SIZE_DIP) return null;
  return display;
}

function clipTargetToDisplay(
  display: TargetHighlightRectDip,
  target: TargetHighlightRectDip,
  tone: TargetHighlightTone,
): TargetHighlightVisibleView | null {
  const targetRight = target.x + target.width;
  const targetBottom = target.y + target.height;
  const displayRight = display.x + display.width;
  const displayBottom = display.y + display.height;
  const left = Math.max(target.x, display.x);
  const top = Math.max(target.y, display.y);
  const right = Math.min(targetRight, displayRight);
  const bottom = Math.min(targetBottom, displayBottom);
  const width = right - left;
  const height = bottom - top;
  if (!(width > 0) || !(height > 0)) return null;
  return {
    targetRect: { left: left - display.x, top: top - display.y, width, height },
    tone,
    clipped: {
      left: target.x < display.x,
      top: target.y < display.y,
      right: targetRight > displayRight,
      bottom: targetBottom > displayBottom,
    },
  };
}

/** 严格解析并裁剪；任何异常或非法输入返回 invalid，不向外抛出。 */
export function resolveTargetHighlightState(raw: unknown): TargetHighlightResolution {
  try {
    if (!isRecord(raw) || hasSymbolKeys(raw)) return INVALID;
    const keys = Object.keys(raw);
    if (keys.length < 2 || keys.some((key) => !STATE_KEYS.has(key))) return INVALID;
    if (!keys.includes('displayBoundsDip') || !keys.includes('targetRectDip')) return INVALID;

    const rawDisplay = parseRect(raw.displayBoundsDip);
    const rawTarget = parseRect(raw.targetRectDip);
    if (!rawDisplay || !rawTarget) return INVALID;

    const rawTone = raw.tone;
    if (rawTone !== undefined && rawTone !== 'default' && rawTone !== 'uncertain') return INVALID;
    const tone: TargetHighlightTone = rawTone === 'uncertain' ? 'uncertain' : 'default';

    const displayBoundsDip = normalizeDisplayBounds(rawDisplay);
    if (!displayBoundsDip) return INVALID;

    const view = clipTargetToDisplay(displayBoundsDip, rawTarget, tone);
    if (!view) return { status: 'hidden', displayBoundsDip };
    return { status: 'visible', displayBoundsDip, view };
  } catch {
    return INVALID;
  }
}
