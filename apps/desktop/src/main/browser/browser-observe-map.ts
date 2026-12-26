import { createHash } from 'node:crypto';
import {
  BROWSER_OBSERVE_MAX_ELEMENTS,
  type BrowserObserveElement,
  type DisplayGeometry,
  type DisplayGeometrySnapshot,
  type SpatialRect,
} from '@wbfm/shared/schemas';
import type { RawBrowserObservation } from './browser-observe';

/** v7.9 Task 4：浏览器视口 CSS 矩形 → 屏幕 DIP 矩形映射与观察结果组装。 */

interface BrowserObservationBuildInput {
  maxElements: number;
  frameId: string;
  pageGeneration: number;
  /** 弱引用身份种子：绑定 runId 与页面 URL 哈希，重连/换页后旧 ref 不碰撞复用。 */
  runId: string;
  urlHash: string;
  now: number;
  contentBoundsDip?: { x: number; y: number; width: number; height: number } | null;
  windowVisible: boolean;
  zoomFactor: number;
  geometry?: DisplayGeometrySnapshot | null;
}

interface BuiltBrowserObservation {
  elements: BrowserObserveElement[];
  truncated: boolean;
  scroll: { x: number; y: number };
  viewport: { width: number; height: number; dpr: number; zoom: number };
  coordinateMapping: 'screen' | 'dom-only';
  gaps: { iframes: number; canvases: number; shadowRoots: number };
  signature: string;
}

interface ViewportMapInput {
  contentBoundsDip?: { x: number; y: number; width: number; height: number } | null;
  windowVisible: boolean;
  zoomFactor: number;
  devicePixelRatio: number;
  geometry?: DisplayGeometrySnapshot | null;
  now: number;
}

const REF_MAX = 80;

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validRect(rect: unknown): rect is { x: number; y: number; width: number; height: number } {
  if (!rect || typeof rect !== 'object') return false;
  const value = rect as Record<string, unknown>;
  return [value.x, value.y, value.width, value.height].every(finite);
}

function containsDip(
  rect: { x: number; y: number; width: number; height: number },
  point: { x: number; y: number },
): boolean {
  return point.x >= rect.x && point.y >= rect.y && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
}

function resolveMappingDisplay(input: {
  contentBoundsDip?: { x: number; y: number; width: number; height: number } | null;
  windowVisible: boolean; zoomFactor: number; devicePixelRatio: number;
  geometry?: DisplayGeometrySnapshot | null;
}): DisplayGeometry | null {
  const bounds = input.contentBoundsDip;
  const geometry = input.geometry;
  if (!bounds || !geometry || !input.windowVisible ||
      !finite(input.zoomFactor) || input.zoomFactor <= 0 || input.zoomFactor > 8 ||
      !finite(input.devicePixelRatio) || input.devicePixelRatio <= 0 ||
      !(bounds.width > 0) || !(bounds.height > 0)) return null;
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const matches = geometry.displays.filter((display) =>
    display.geometryVersion === geometry.geometryVersion && containsDip(display.boundsDip, center));
  matches.sort((a, b) => a.boundsDip.width * a.boundsDip.height - b.boundsDip.width * b.boundsDip.height);
  const display = matches[0];
  if (!display) return null;
  const dip = display.boundsDip;
  // 窗口跨屏或部分离屏时无法用单一显示器原点可靠映射，整体降级 dom-only。
  if (bounds.x < dip.x - 0.5 || bounds.y < dip.y - 0.5 ||
      bounds.x + bounds.width > dip.x + dip.width + 0.5 ||
      bounds.y + bounds.height > dip.y + dip.height + 0.5) return null;
  const expectedDpr = display.scaleFactor * input.zoomFactor;
  if (Math.abs(input.devicePixelRatio - expectedDpr) > Math.max(0.1, expectedDpr * 0.05)) return null;
  return display;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** CSS 视口矩形 → DIP 全局空间；窗口不可见、跨屏、DPI/缩放不一致或数据异常时返回 null（dom-only）。 */
export function mapViewportRectToSpatial(
  rect: { x: number; y: number; width: number; height: number },
  input: ViewportMapInput,
): SpatialRect | null {
  if (!validRect(rect) || !(rect.width > 0) || !(rect.height > 0)) return null;
  if (!Number.isSafeInteger(input.now) || input.now < 0) return null;
  const display = resolveMappingDisplay({
    contentBoundsDip: input.contentBoundsDip, windowVisible: input.windowVisible,
    zoomFactor: input.zoomFactor, devicePixelRatio: input.devicePixelRatio, geometry: input.geometry,
  });
  const bounds = input.contentBoundsDip;
  if (!display || !bounds) return null;
  const x = round2(bounds.x + rect.x * input.zoomFactor);
  const y = round2(bounds.y + rect.y * input.zoomFactor);
  const width = round2(rect.width * input.zoomFactor);
  const height = round2(rect.height * input.zoomFactor);
  if (!(width > 0) || !(height > 0)) return null;
  const dip = display.boundsDip;
  if (x < dip.x - 0.5 || y < dip.y - 0.5 ||
      x + width > dip.x + dip.width + 0.5 || y + height > dip.y + dip.height + 0.5) return null;
  return {
    space: 'dipGlobal', x, y, width, height,
    displayId: display.displayId, scaleFactor: display.scaleFactor,
    geometryVersion: display.geometryVersion, observedAt: input.now,
  };
}

function hashRef(seed: string): string {
  return createHash('sha256').update(seed).digest('hex').slice(0, 16);
}

/** 组装带稳定弱引用和可选屏幕矩形的观察响应；不读取文件、不修改页面。 */
export function buildBrowserObservation(
  raw: RawBrowserObservation,
  input: BrowserObservationBuildInput,
): BuiltBrowserObservation {
  const limit = Math.min(Math.max(Math.trunc(input.maxElements), 1), BROWSER_OBSERVE_MAX_ELEMENTS);
  const displayReady = resolveMappingDisplay({
    contentBoundsDip: input.contentBoundsDip, windowVisible: input.windowVisible,
    zoomFactor: input.zoomFactor, devicePixelRatio: raw.dpr, geometry: input.geometry,
  }) !== null;
  const elements: BrowserObserveElement[] = raw.elements.slice(0, limit).map((element) => {
    const spatialRect = element.visible
      ? mapViewportRectToSpatial(element.rect, {
        contentBoundsDip: input.contentBoundsDip, windowVisible: input.windowVisible,
        zoomFactor: input.zoomFactor, devicePixelRatio: raw.dpr,
        geometry: input.geometry, now: input.now,
      })
      : null;
    return {
      elementRef: `g${input.pageGeneration}:${hashRef(`${input.runId}|${input.urlHash}|${element.weakPath}|${element.role}|${element.name}`)}`.slice(0, REF_MAX),
      role: element.role,
      name: element.name,
      ...(element.textSummary ? { textSummary: element.textSummary } : {}),
      rect: element.rect,
      visible: element.visible,
      ...(element.disabled !== undefined ? { disabled: element.disabled } : {}),
      ...(element.masked ? { masked: true } : {}),
      spatialRect,
    };
  });
  return {
    elements,
    truncated: raw.truncated || raw.elements.length > limit,
    scroll: raw.scroll,
    viewport: { width: raw.viewport.width, height: raw.viewport.height, dpr: raw.dpr, zoom: input.zoomFactor },
    coordinateMapping: displayReady ? 'screen' : 'dom-only',
    gaps: { iframes: raw.iframes, canvases: raw.canvases, shadowRoots: raw.shadowRoots },
    signature: raw.signature,
  };
}
