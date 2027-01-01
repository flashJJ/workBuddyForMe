/**
 * 桌面主进程启动辅助（2026-12-30 工程卫生：从 index.ts 外迁，行为保持）。
 * 托管 Next 栈启动与启动失败兜底弹窗；不持有 index.ts 的模块级窗口状态。
 */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, dialog, safeStorage } from 'electron';
import { startCipherServer, type CipherEndpoint } from '../cipher-server';
import type { ServerExitInfo } from './server-supervisor';
import { resolveServerPath } from '../config';
import { startManagedServer, type ManagedServer } from '../server-manager';
import type { BootSession } from '../splash/boot-session';
import type { WindowBootInfo } from '../window';

export interface ManagedStackResult {
  managedServer: ManagedServer | null;
  cipherEndpoint: CipherEndpoint | null;
  boot: WindowBootInfo | null;
}

/** 打包态启动密码桥与托管 Next 服务；开发态直连 Next dev，不托管 token */
export async function startAppManagedStack(input: {
  isDev: boolean;
  bootOverride: WindowBootInfo | null;
  bootSession: BootSession | null;
  /** v7.70 REL-03：运行期非主动退出的监督回调 */
  onServerExit?: (info: ServerExitInfo) => void;
}): Promise<ManagedStackResult> {
  // v7.10 R1-3：隔离 E2E boot（token 已从 env 删除）
  if (input.bootOverride) return { managedServer: null, cipherEndpoint: null, boot: input.bootOverride };
  if (input.isDev) return { managedServer: null, cipherEndpoint: null, boot: null };
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error('系统密钥链不可用，无法启动（safeStorage unavailable）');
  }
  try {
    const cipherEndpoint = await startCipherServer(randomBytes(24).toString('hex'));
    input.bootSession?.mark('cipher-ready');
    input.bootSession?.phase('cipher-ready');
    console.error('[wbfm] cipher 桥就绪:', cipherEndpoint.url);
    const managedServer = await startManagedServer({
      userDataDir: app.getPath('userData'),
      serverPath: resolveServerPath(),
      cipher: { url: cipherEndpoint.url, token: cipherEndpoint.token },
      appVersion: app.getVersion(),
      onForked: () => {
        input.bootSession?.mark('server-forked');
        input.bootSession?.phase('server-forked');
      },
      onHealthy: () => {
        input.bootSession?.mark('server-healthy');
        input.bootSession?.phase('server-healthy');
      },
      onExit: input.onServerExit,
    });
    console.error('[wbfm] 托管服务就绪:', managedServer.url);
    return {
      managedServer,
      cipherEndpoint,
      boot: { url: managedServer.url, token: managedServer.token },
    };
  } catch (error) {
    console.error('[wbfm] 启动失败:', error);
    throw error;
  }
}

/**
 * v7.70 REL-03：监督重启——复用原端口与令牌，使既有窗口的 preload token 继续有效；
 * 恢复成功后由监督器 reload 窗口，无需重建所有窗口或让用户重开应用。
 */
export async function restartAppManagedServer(input: {
  previous: ManagedServer;
  cipher: CipherEndpoint;
  onServerExit?: (info: ServerExitInfo) => void;
}): Promise<ManagedServer> {
  return startManagedServer({
    userDataDir: app.getPath('userData'),
    serverPath: resolveServerPath(),
    cipher: { url: input.cipher.url, token: input.cipher.token },
    appVersion: app.getVersion(),
    port: input.previous.port,
    token: input.previous.token,
    onExit: input.onServerExit,
  });
}

/** 启动失败兜底：打包态无控制台，落盘堆栈并弹窗，避免「双击没反应」。 */
export function reportStartupFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const detail = error instanceof Error && error.stack ? error.stack : message;
  const logPath = join(app.getPath('userData'), 'startup-error.log');
  try {
    writeFileSync(logPath, `[${new Date().toISOString()}] ${detail}\n`, 'utf8');
  } catch {
    // 日志写不进也不阻塞弹窗
  }
  dialog.showErrorBox('WorkBuddyForMe 启动失败', `${message}\n\n详细堆栈见：${logPath}`);
}
