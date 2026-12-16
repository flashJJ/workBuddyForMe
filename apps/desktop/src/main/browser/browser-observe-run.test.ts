import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { observeBrowserWindow, trackBrowserPageGeneration, type BrowserObserveEntry } from './browser-observe-run';

const raw = {
  dpr: 1.25,
  scroll: { x: 0, y: 0 },
  viewport: { width: 800, height: 600 },
  signature: '10:1:20',
  iframes: 0,
  canvases: 0,
  shadowRoots: 0,
  elements: [{
    role: 'button', name: '确定', rect: { x: 10, y: 20, width: 80, height: 24 },
    visible: true, weakPath: '0/1',
  }],
  truncated: false,
};

function fakeEntry(overrides: {
  executeJavaScript?: ReturnType<typeof vi.fn>;
  isVisible?: boolean;
} = {}) {
  const webContents = {
    executeJavaScript: overrides.executeJavaScript ?? vi.fn(async () => raw),
    getZoomFactor: () => 1,
    getURL: () => 'https://example.com/',
  };
  const window = {
    webContents,
    isDestroyed: () => false,
    isVisible: () => overrides.isVisible ?? true,
    isMinimized: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
  };
  const entry: BrowserObserveEntry = { window: window as unknown as BrowserWindow, pageGeneration: 1, lastSignature: null };
  return { entry, webContents };
}

const options = {
  info: { domain: 'example.com', urlHash: 'hash' },
  now: () => 2000,
};

describe('observeBrowserWindow', () => {
  it('返回顶层文档观察与帧内代际引用；大 DOM 变化才升级 pageGeneration', async () => {
    const { entry, webContents } = fakeEntry();
    const first = await observeBrowserWindow(entry, { runId: 'r1', maxElements: 80 }, options);
    expect(first).toMatchObject({
      ok: true, domain: 'example.com', frameId: 'main', pageGeneration: 1,
      coordinateMapping: 'dom-only',
    });
    expect(first.elements?.[0]?.elementRef).toMatch(/^g1:/);
    expect(entry.lastSignature).toBe('10:1:20');

    webContents.executeJavaScript.mockResolvedValueOnce({ ...raw, signature: '12:1:30' });
    const minor = await observeBrowserWindow(entry, { runId: 'r1', maxElements: 80 }, options);
    expect(minor.pageGeneration).toBe(1);

    webContents.executeJavaScript.mockResolvedValueOnce({ ...raw, signature: '80:1:30' });
    const large = await observeBrowserWindow(entry, { runId: 'r1', maxElements: 80 }, options);
    expect(large.pageGeneration).toBe(2);
    expect(large.elements?.[0]?.elementRef).toMatch(/^g2:/);
    expect(webContents.executeJavaScript).toHaveBeenCalledTimes(3);
  });

  it('导航与 in-page 导航均递增代际并清空 DOM 签名基准', () => {
    const listeners = new Map<string, () => void>();
    const webContents = {
      on: (event: string, cb: () => void) => { listeners.set(event, cb); },
    };
    const entry = { pageGeneration: 1, lastSignature: '10:1:20' };
    trackBrowserPageGeneration(webContents, entry);
    listeners.get('did-navigate')!();
    expect(entry).toEqual({ pageGeneration: 2, lastSignature: null });
    entry.lastSignature = '12:1:20';
    listeners.get('did-navigate-in-page')!();
    expect(entry).toEqual({ pageGeneration: 3, lastSignature: null });
  });

  it('畸形观察或脚本异常返回 OBSERVE_FAILED，不抛异常', async () => {
    const malformed = fakeEntry({ executeJavaScript: vi.fn(async () => ({ bad: true })) });
    expect(await observeBrowserWindow(malformed.entry, { runId: 'r1', maxElements: 80 }, options))
      .toMatchObject({ ok: false, error: 'OBSERVE_FAILED', domain: 'example.com' });
    const thrown = fakeEntry({
      executeJavaScript: vi.fn(async () => { throw new Error('renderer gone'); }),
    });
    expect(await observeBrowserWindow(thrown.entry, { runId: 'r1', maxElements: 80 }, options))
      .toMatchObject({ ok: false, error: 'OBSERVE_FAILED' });
  });
});
