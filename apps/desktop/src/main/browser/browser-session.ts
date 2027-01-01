import type {
  BrowserActionResponse,
  BrowserCloseResponse,
  BrowserObserveRequest,
  BrowserObserveResponse,
  BrowserOpenRequest,
  BrowserOpenResponse,
  BrowserReadResponse,
  BrowserSnapshotRequest,
  BrowserSnapshotResponse,
  BrowserTypeRequest,
} from '@wbfm/shared/schemas';
import { evaluateBrowserUrl, isPrivateBrowserFetchAllowed } from './browser-guard';
import {
  buildBrowserTypeScript,
  interpretBrowserTypeResult,
  verifyBrowserActionUrl,
} from './browser-action-guard';
import {
  observeBrowserWindow,
  type BrowserSessionManagerOptions,
} from './browser-observe-run';
import {
  createBrowserSessionEntry,
  destroyBrowserSessionEntry,
  loadBrowserSessionUrl,
  rulesOf,
  type BrowserSessionEntry,
} from './browser-session-entry';
import { urlInfo } from './browser-url';

/**
 * v2.13 M5：隔离网页会话管理器（desktop 主进程）。
 * - 每个 runId 一个 BrowserWindow + 非持久 session 分区；
 * - 不导入主浏览器 Cookie，不持久登录态；禁止下载 / 弹窗 / 外部协议 / 新窗口；
 * - 导航与重定向逐次复核协议、私网与域名规则；终态 / 退出销毁窗口并清理缓存。
 */

const READ_DEFAULT = 8000;
const SNAPSHOT_MAX_EDGE = 1568;

interface BrowserSessionManager {
  open(request: BrowserOpenRequest): Promise<BrowserOpenResponse>;
  read(request: { runId: string; maxChars: number }): Promise<BrowserReadResponse>;
  snapshot(request: BrowserSnapshotRequest): Promise<BrowserSnapshotResponse>;
  observe(request: BrowserObserveRequest): Promise<BrowserObserveResponse>;
  click(request: { runId: string; selector?: string; text?: string }): Promise<BrowserActionResponse>;
  type(request: BrowserTypeRequest): Promise<BrowserActionResponse>;
  close(runId: string): Promise<BrowserCloseResponse>;
  closeAll(): void;
}

export function createBrowserSessionManager(
  options: BrowserSessionManagerOptions = {},
): BrowserSessionManager {
  const entries = new Map<string, BrowserSessionEntry>();

  const withEntry = <T>(
    runId: string,
    fallback: (error: 'NO_SESSION') => T,
    action: (entry: BrowserSessionEntry) => Promise<T>,
  ): Promise<T> => {
    const entry = entries.get(runId);
    if (!entry) return Promise.resolve(fallback('NO_SESSION'));
    return action(entry);
  };

  /** v7.38 P0-4：动作执行前按当前页面 URL 复核打开时的域名/协议/私网规则 */
  const verifyCurrentUrl = (entry: BrowserSessionEntry) =>
    verifyBrowserActionUrl(entry.window.webContents.getURL(), entry.rules, {
      allowPrivate: isPrivateBrowserFetchAllowed(),
    });

  return {
    async open(request) {
      const rules = rulesOf(request);
      const check = evaluateBrowserUrl(request.url, rules, {
        allowPrivate: isPrivateBrowserFetchAllowed(),
      });
      if (!check.allowed) {
        return {
          ok: false,
          error: check.reason,
          ...(check.domain ? { blockedDomain: check.domain } : {}),
        };
      }
      const existing = entries.get(request.runId);
      if (existing && !existing.window.isDestroyed()) {
        return loadBrowserSessionUrl(entries, existing, check.url.toString());
      }
      const entry = createBrowserSessionEntry(request, rules);
      if (!entry) return { ok: false, error: 'LOAD_FAILED' };
      entries.set(request.runId, entry);
      return loadBrowserSessionUrl(entries, entry, check.url.toString());
    },

    read(request) {
      return withEntry<BrowserReadResponse>(request.runId, () => ({ ok: false, error: 'NO_SESSION' }), async (entry) => {
        const url = entry.window.webContents.getURL();
        const info = urlInfo(url);
        const raw = await entry.window.webContents.executeJavaScript(
          '(() => document.body ? document.body.innerText || "" : "")()',
          true,
        );
        const text = String(raw ?? '');
        const max = Math.min(Math.max(request.maxChars || READ_DEFAULT, 1), 20000);
        return {
          ok: true,
          ...info,
          title: entry.window.getTitle().slice(0, 200),
          text: text.slice(0, max),
          truncated: text.length > max,
        };
      });
    },

    snapshot(request) {
      return withEntry<BrowserSnapshotResponse>(request.runId, () => ({ ok: false, error: 'NO_SESSION' }), async (entry) => {
        const url = entry.window.webContents.getURL();
        const info = urlInfo(url);
        const image = await entry.window.webContents.capturePage();
        const size = image.getSize();
        const scale = Math.min(1, SNAPSHOT_MAX_EDGE / Math.max(size.width, size.height));
        const resized =
          scale < 1
            ? image.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale) })
            : image;
        const final = resized.getSize();
        return {
          ok: true,
          ...info,
          imageBase64: resized.toPNG().toString('base64'),
          mimeType: 'image/png' as const,
          width: final.width,
          height: final.height,
        };
      });
    },

    observe(request) {
      return withEntry<BrowserObserveResponse>(request.runId, () => ({ ok: false, error: 'NO_SESSION' }), (entry) =>
        observeBrowserWindow(entry, request, {
          info: urlInfo(entry.window.webContents.getURL()),
          getGeometry: options.getGeometry,
          now: options.now ?? Date.now,
        }),
      );
    },

    click(request) {
      return withEntry<BrowserActionResponse>(request.runId, () => ({ ok: false, error: 'NO_SESSION' }), async (entry) => {
        const { blocked, info } = verifyCurrentUrl(entry);
        if (blocked) return { ok: false, error: blocked, ...info };
        const matched = await entry.window.webContents.executeJavaScript(
          `((selector, text) => {
            const find = () => {
              if (selector) return document.querySelector(selector);
              const nodes = Array.from(document.querySelectorAll('button,a,input[type=submit],[role=button]'));
              return nodes.find((node) => ((node.innerText || node.value || '').trim().includes(text)));
            };
            const target = find();
            if (!target) return false;
            target.click();
            return true;
          })(${JSON.stringify(request.selector ?? null)}, ${JSON.stringify(request.text ?? '')})`,
          true,
        );
        return { ok: true, matched: Boolean(matched), ...info };
      });
    },

    type(request) {
      return withEntry<BrowserActionResponse>(request.runId, () => ({ ok: false, error: 'NO_SESSION' }), async (entry) => {
        const { blocked, info } = verifyCurrentUrl(entry);
        if (blocked) return { ok: false, error: blocked, ...info };
        const result = await entry.window.webContents.executeJavaScript(
          buildBrowserTypeScript(request),
          true,
        );
        return interpretBrowserTypeResult(result, info);
      });
    },

    async close(runId) {
      const entry = entries.get(runId);
      if (!entry) return { ok: false, error: 'NO_SESSION' };
      await destroyBrowserSessionEntry(entries, entry);
      return { ok: true };
    },

    closeAll() {
      for (const entry of entries.values()) {
        try {
          if (!entry.window.isDestroyed()) entry.window.destroy();
        } catch {
          // ignore
        }
      }
      entries.clear();
    },
  };
}
