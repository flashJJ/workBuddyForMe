/**
 * CLI 沙箱执行器（v5.2 M3）：把宿主管理器适配成 core 可注入的 SandboxTaskRunner。
 * 宿主缺失时 available() 返回 false，调用方沿用直连 spawn（策略由 M5 收紧）。
 */
import { existsSync } from 'node:fs';
import { ApiError } from '@wbfm/shared/errors';
import type {
  SandboxEffectiveMode,
  SandboxRunOutcome,
  SandboxRunRequest,
  SandboxTaskRunner,
} from '@wbfm/shared/schemas';
import { createSandboxHostManager, type SandboxHostManager } from './host';

export interface SandboxTaskRunnerOptions {
  hostPath: string;
  nodePath?: string;
  mode?: SandboxEffectiveMode;
  network?: boolean;
  idleMs?: number;
  hostCwd?: string;
  authorizedRoots?: () => string[];
}

export function createSandboxTaskRunner(
  options: SandboxTaskRunnerOptions,
): SandboxTaskRunner {
  let manager: SandboxHostManager | null = null;

  function ensure(): SandboxHostManager {
    if (!manager) {
      manager = createSandboxHostManager({
        hostPath: options.hostPath,
        ...(options.nodePath ? { nodePath: options.nodePath } : {}),
        ...(options.mode ? { mode: options.mode } : {}),
        ...(options.network === undefined ? {} : { network: options.network }),
        ...(options.idleMs ? { idleMs: options.idleMs } : {}),
        ...(options.hostCwd ? { hostCwd: options.hostCwd } : {}),
        ...(options.authorizedRoots ? { authorizedRoots: options.authorizedRoots } : {}),
      });
    }
    return manager;
  }

  return {
    available() {
      return existsSync(options.hostPath);
    },

    async run(request: SandboxRunRequest): Promise<SandboxRunOutcome> {
      const host = ensure();
      try {
        const result = await host.runTask({
          kind: 'cli',
          command: request.command,
          args: request.args,
          cwd: request.cwd,
          timeoutMs: request.timeoutMs,
          ...(request.env ? { env: request.env } : {}),
          ...(request.stdin ? { stdin: request.stdin } : {}),
          ...(request.signal ? { signal: request.signal } : {}),
          ...(request.requestPermission ? { requestPermission: request.requestPermission } : {}),
          onStdout: request.onStdout,
          onStderr: request.onStderr,
        });
        return {
          exitCode: result.exitCode,
          cancelled: result.cancelled === true,
          timedOut: false,
          mode: result.mode,
          error: null,
        };
      } catch (error) {
        const mode = host.status().mode;
        if (error instanceof ApiError && error.code === 'SANDBOX_TASK_TIMEOUT') {
          return {
            exitCode: null,
            cancelled: false,
            timedOut: true,
            mode,
            error: error.message,
          };
        }
        return {
          exitCode: null,
          cancelled: request.signal?.aborted === true,
          timedOut: false,
          mode,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },

    async shutdown() {
      await manager?.shutdown('quit');
      manager = null;
    },
  };
}
