/**
 * v7.70 REL-03：托管服务运行期监督（有界退避重启）。
 *
 * 只在子进程非主动退出时触发；每次重试用同一端口/令牌，因此既有窗口的
 * preload token 与 base URL 仍然有效，恢复后只需 reload。连续失败达到上限
 * 时交给 onFatal 弹出明确错误/重启入口，避免无限重启风暴。
 */
import type { ManagedServer } from '../server-manager';

export interface ServerExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface ServerSupervisorDeps {
  getServer: () => ManagedServer | null;
  setServer: (server: ManagedServer) => void;
  restart: (previous: ManagedServer) => Promise<ManagedServer>;
  reloadWindows: () => void;
  onFatal: (error: unknown) => void;
  onAttempt?: (attempt: number) => void;
  maxRestarts?: number;
  backoffMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
}

export interface ServerSupervisor {
  handleUnexpectedExit(info?: ServerExitInfo): Promise<void>;
  stop(): void;
  isRecovering(): boolean;
  attempts(): number;
}

export function createServerSupervisor(deps: ServerSupervisorDeps): ServerSupervisor {
  const maxRestarts = deps.maxRestarts ?? 3;
  const backoffMs = deps.backoffMs ?? [500, 1_500, 3_000];
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let recovering = false;
  let stopped = false;
  let attempts = 0;

  const handleUnexpectedExit = async (_info?: ServerExitInfo): Promise<void> => {
    if (stopped || recovering) return;
    if (attempts >= maxRestarts) {
      deps.onFatal(new Error('托管服务连续重启失败'));
      return;
    }
    const previous = deps.getServer();
    if (!previous) return;

    recovering = true;
    attempts += 1;
    deps.onAttempt?.(attempts);
    try {
      await sleep(backoffMs[Math.min(attempts - 1, backoffMs.length - 1)] ?? 0);
      if (stopped) {
        recovering = false;
        return;
      }
      const next = await deps.restart(previous);
      if (stopped) {
        recovering = false;
        await next.stop().catch(() => undefined);
        return;
      }
      deps.setServer(next);
      deps.reloadWindows();
      console.error(`[server] 监督重启成功（第 ${attempts} 次），已刷新窗口`);
      recovering = false;
    } catch (error) {
      console.error(`[server] 监督重启失败（第 ${attempts} 次）`, error);
      recovering = false;
      if (stopped) return;
      if (attempts >= maxRestarts) {
        deps.onFatal(error);
        return;
      }
      // 重启启动失败不会触发新子进程的 onExit（未 ready），由监督器继续下一次退避。
      void handleUnexpectedExit();
      return;
    }
  };

  return {
    handleUnexpectedExit,
    stop() {
      stopped = true;
    },
    isRecovering: () => recovering,
    attempts: () => attempts,
  };
}
