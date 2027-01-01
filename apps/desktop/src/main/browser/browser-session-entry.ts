import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { BrowserWindow, session } from 'electron';
import type { BrowserOpenRequest, BrowserOpenResponse } from '@wbfm/shared/schemas';
import {
  attachBrowserDnsRequestGuard,
  evaluateBrowserUrl,
  type BrowserDomainRules,
  type BrowserRequestSessionLike,
  type HostAddressResolver,
  isPrivateBrowserFetchAllowed,
} from './browser-guard';
import { trackBrowserPageGeneration } from './browser-observe-run';
import { urlInfo } from './browser-url';

/**
 * v2.13 M5：隔离网页会话的创建/装载/销毁（从 browser-session 拆出守行数门禁）。
 * 保持原有行为：一次性非持久分区、导航逐次复核、超时与拦截错误映射、销毁清理缓存。
 */

const LOAD_TIMEOUT_MS = 20_000;

export interface BrowserSessionEntry {
  runId: string;
  partition: string;
  window: BrowserWindow;
  /** v7.38 P0-4：打开时的域名规则；click/type 动作前按当前 URL 复核 */
  rules: BrowserDomainRules;
  blocked: { domain?: string; reason: 'URL_REJECTED' | 'NAVIGATION_BLOCKED' } | null;
  /** v7.9 Task 4：导航/大 DOM 变更递增；elementRef 前缀绑定该代际。 */
  pageGeneration: number;
  lastSignature: string | null;
}

export function rulesOf(request: BrowserOpenRequest): BrowserDomainRules {
  return { allow: request.allowDomains, deny: request.denyDomains };
}

/** v7.70：主进程 DNS 解析（返回全部 A/AAAA 地址，供 DNS 级 SSRF 复核） */
const resolveHostAddresses: HostAddressResolver = async (hostname) => {
  const records = await lookup(hostname, { all: true });
  return records.map((record) => record.address);
};

export function createBrowserSessionEntry(
  request: BrowserOpenRequest,
  rules: BrowserDomainRules,
): BrowserSessionEntry | null {
  const partition = `wbfm-browser-${randomBytes(8).toString('hex')}`;
  // E2E/本地夹具（WBFM_FETCH_ALLOW_PRIVATE=1）放行私网解析；生产默认 fail-closed
  const allowPrivate = isPrivateBrowserFetchAllowed();
  const ses = session.fromPartition(partition);
  ses.on('will-download', (event) => event.preventDefault());
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  // v7.38 P0-4：权限「检查」也一律拒绝（不只拦请求）
  ses.setPermissionCheckHandler(() => false);

  const window = new BrowserWindow({
    show: true,
    width: 1000,
    height: 720,
    title: 'WorkBuddyForMe 隔离网页',
    webPreferences: {
      session: ses,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  const entry: BrowserSessionEntry = {
    runId: request.runId, partition, window, rules, blocked: null, pageGeneration: 1, lastSignature: null,
  };
  const guard = (target: string): boolean => {
    const check = evaluateBrowserUrl(target, rules, { allowPrivate });
    if (check.allowed) return true;
    entry.blocked = { reason: check.reason, ...(check.domain ? { domain: check.domain } : {}) };
    return false;
  };
  trackBrowserPageGeneration(window.webContents, entry);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => {
    if (!guard(target)) event.preventDefault();
  });
  window.webContents.on('will-redirect', (event, target) => {
    if (!guard(target)) event.preventDefault();
  });
  // v7.70：主框架请求 DNS 解析级复核（初始导航 + 重定向；阻断解析到回环/私网的域名）
  attachBrowserDnsRequestGuard(
    ses as unknown as BrowserRequestSessionLike,
    rules,
    (blocked) => { entry.blocked = blocked; },
    resolveHostAddresses,
    { allowPrivate },
  );
  return entry;
}

export async function destroyBrowserSessionEntry(
  entries: Map<string, BrowserSessionEntry>,
  entry: BrowserSessionEntry,
): Promise<void> {
  entries.delete(entry.runId);
  try {
    const ses = entry.window.webContents.session;
    if (!entry.window.isDestroyed()) entry.window.destroy();
    await ses.clearStorageData();
    await ses.clearCache();
  } catch {
    // 窗口/会话已销毁：终止路径无需报错
  }
}

export async function loadBrowserSessionUrl(
  entries: Map<string, BrowserSessionEntry>,
  entry: BrowserSessionEntry,
  url: string,
): Promise<BrowserOpenResponse> {
  entry.blocked = null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const loaded = await Promise.race([
      entry.window.loadURL(url),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('load_timeout')), LOAD_TIMEOUT_MS);
      }),
    ]);
    void loaded;
  } catch {
    await destroyBrowserSessionEntry(entries, entry);
    const info = urlInfo(url);
    const blocked = entry.blocked as { reason: 'URL_REJECTED' | 'NAVIGATION_BLOCKED'; domain?: string } | null;
    if (blocked) {
      return { ok: false, error: blocked.reason, ...(blocked.domain ? { blockedDomain: blocked.domain } : {}), ...info };
    }
    return { ok: false, error: 'LOAD_FAILED', ...info };
  } finally {
    if (timer) clearTimeout(timer);
  }
  const blocked = entry.blocked as { reason: 'URL_REJECTED' | 'NAVIGATION_BLOCKED'; domain?: string } | null;
  if (blocked) {
    await destroyBrowserSessionEntry(entries, entry);
    const info = urlInfo(url);
    return { ok: false, error: blocked.reason, ...(blocked.domain ? { blockedDomain: blocked.domain } : {}), ...info };
  }
  const finalUrl = entry.window.webContents.getURL() || url;
  const info = urlInfo(finalUrl);
  return {
    ok: true,
    sessionId: entry.partition,
    domain: info.domain,
    urlHash: info.urlHash,
    title: entry.window.getTitle().slice(0, 200),
    status: 200,
  };
}
