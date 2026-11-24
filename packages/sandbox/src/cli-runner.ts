/**
 * CLI 沙箱执行器（v5.2 M3/M5）：把宿主管理器适配成 core 可注入的 SandboxTaskRunner。
 * 请求沙箱但只能 app_layer 时：未确认 → 拒绝；显式确认 → 降级执行并写审计。
 */
import { existsSync } from 'node:fs';
import { ApiError } from '@wbfm/shared/errors';
import {
  decideSandboxPolicy,
  type SandboxAuditEvent,
  type SandboxEffectiveMode,
  type SandboxRunOutcome,
  type SandboxRunRequest,
  type SandboxStatus,
  type SandboxTaskRunner,
} from '@wbfm/shared/schemas';
import { createSandboxHostManager, type SandboxHostManager } from './host';
import { detectSandboxMode } from './sandbox-probe';

export interface SandboxTaskRunnerOptions {
  hostPath: string;
  nodePath?: string;
  mode?: SandboxEffectiveMode;
  network?: boolean;
  idleMs?: number;
  hostCwd?: string;
  authorizedRoots?: () => string[];
  onAudit?: (event: SandboxAuditEvent) => void;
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
        ...(options.onAudit ? { onAudit: options.onAudit } : {}),
      });
    }
    return manager;
  }

  function effectiveMode(host: SandboxHostManager): SandboxEffectiveMode {
    if (host.status().state === 'running') return host.status().mode;
    return options.mode ?? detectSandboxMode().mode;
  }

  return {
    available() {
      return existsSync(options.hostPath);
    },

    status(): SandboxStatus {
      const host = ensure();
      const base = host.status();
      const mode = effectiveMode(host);
      return {
        ...base,
        mode,
        degraded: mode !== 'appcontainer',
        degradedReason: mode === 'appcontainer' ? null : (base.degradedReason ?? mode),
      };
    },

    async run(request: SandboxRunRequest): Promise<SandboxRunOutcome> {
      const host = ensure();
      const mode = effectiveMode(host);
      const decision = decideSandboxPolicy({
        requested: 'sandbox',
        effective: mode,
        interactive: true,
        degradedConfirmed: request.allowDegraded === true,
      });
      if (decision.action === 'deny') {
        options.onAudit?.({
          kind: 'sandbox_denied',
          detail: { reason: decision.code, effective: mode, command: request.command },
        });
        return {
          exitCode: null,
          cancelled: false,
          timedOut: false,
          mode,
          error: decision.message,
          errorCode: decision.code,
        };
      }
      if (decision.degraded) {
        options.onAudit?.({
          kind: 'sandbox_degraded',
          detail: { effective: mode, confirmed: true },
        });
      }
      const startedAt = Date.now();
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
        options.onAudit?.({
          kind: 'sandbox_task_finished',
          detail: {
            kind: 'cli',
            exitCode: result.exitCode,
            durationMs: result.durationMs,
            mode: result.mode,
            cancelled: result.cancelled === true,
          },
        });
        return {
          exitCode: result.exitCode,
          cancelled: result.cancelled === true,
          timedOut: false,
          mode: result.mode,
          error: null,
        };
      } catch (error) {
        const failedMode = host.status().mode;
        const timedOut = error instanceof ApiError && error.code === 'SANDBOX_TASK_TIMEOUT';
        options.onAudit?.({
          kind: 'sandbox_task_finished',
          detail: {
            kind: 'cli',
            exitCode: null,
            durationMs: Date.now() - startedAt,
            mode: failedMode,
            error: timedOut ? 'timeout' : 'error',
          },
        });
        if (timedOut) {
          return {
            exitCode: null,
            cancelled: false,
            timedOut: true,
            mode: failedMode,
            error: error.message,
          };
        }
        return {
          exitCode: null,
          cancelled: request.signal?.aborted === true,
          timedOut: false,
          mode: failedMode,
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
