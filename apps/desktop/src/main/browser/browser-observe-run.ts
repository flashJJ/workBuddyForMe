import type { BrowserWindow } from 'electron';
import type {
  BrowserObserveRequest, BrowserObserveResponse, DisplayGeometrySnapshot,
} from '@wbfm/shared/schemas';
import {
  buildBrowserObserveScript,
  isLargeDomSignatureChange,
  normalizeRawObservation,
} from './browser-observe';
import { buildBrowserObservation } from './browser-observe-map';

/** 会话观察状态；由 browser-session 的 Entry 提供，导航时由主进程重置代际。 */
export interface BrowserObserveEntry {
  window: BrowserWindow;
  pageGeneration: number;
  lastSignature: string | null;
}

export interface BrowserObserveRunOptions {
  info: { domain: string; urlHash: string };
  getGeometry?: () => DisplayGeometrySnapshot;
  now?: () => number;
}

export type BrowserSessionManagerOptions = Pick<BrowserObserveRunOptions, 'getGeometry' | 'now'>;

export interface BrowserPageGenerationSource {
  on(event: 'did-navigate' | 'did-navigate-in-page', listener: () => void): unknown;
}

/** 导航/in-page 导航递增代际并清空 DOM 签名基准；旧 elementRef 不跨导航复用。 */
export function trackBrowserPageGeneration(
  webContents: BrowserPageGenerationSource,
  entry: Pick<BrowserObserveEntry, 'pageGeneration' | 'lastSignature'>,
): void {
  const bump = (): void => {
    entry.pageGeneration += 1;
    entry.lastSignature = null;
  };
  webContents.on('did-navigate', bump);
  webContents.on('did-navigate-in-page', bump);
}

/** 在主进程执行只读观察脚本，归一化并映射屏幕矩形；任何失败只返回 OBSERVE_FAILED。 */
export async function observeBrowserWindow(
  entry: BrowserObserveEntry,
  request: BrowserObserveRequest,
  options: BrowserObserveRunOptions,
): Promise<BrowserObserveResponse> {
  try {
    const raw = await entry.window.webContents.executeJavaScript(
      buildBrowserObserveScript(request.maxElements), true,
    );
    const normalized = normalizeRawObservation(raw);
    if (!normalized) return { ok: false, error: 'OBSERVE_FAILED', ...options.info };
    if (entry.lastSignature !== null &&
        isLargeDomSignatureChange(entry.lastSignature, normalized.signature)) {
      entry.pageGeneration += 1;
    }
    entry.lastSignature = normalized.signature;
    const alive = !entry.window.isDestroyed();
    const windowVisible = alive && entry.window.isVisible() && !entry.window.isMinimized();
    const contentBoundsDip = alive ? entry.window.getContentBounds() : null;
    const built = buildBrowserObservation(normalized, {
      maxElements: request.maxElements,
      frameId: 'main',
      pageGeneration: entry.pageGeneration,
      runId: request.runId,
      urlHash: options.info.urlHash,
      now: (options.now ?? Date.now)(),
      contentBoundsDip,
      windowVisible,
      zoomFactor: entry.window.webContents.getZoomFactor(),
      geometry: options.getGeometry?.() ?? null,
    });
    const { signature: _signature, ...observation } = built;
    return {
      ok: true, ...options.info, frameId: 'main', pageGeneration: entry.pageGeneration, ...observation,
    };
  } catch {
    return { ok: false, error: 'OBSERVE_FAILED', ...options.info };
  }
}
