import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from '@wbfm/shared/errors';
import {
  SANDBOX_HOST_IDLE_MS,
  SANDBOX_PROTOCOL_VERSION,
  SANDBOX_RESTART_LIMIT,
  SANDBOX_RESTART_WINDOW_MS,
  SANDBOX_TASK_TIMEOUT_MS,
} from '@wbfm/shared/constants';
import type { SandboxEffectiveMode, SandboxStatus } from '@wbfm/shared/schemas';
import { decodeSandboxMessage, encodeSandboxMessage, type SandboxMessage } from '../protocol';
import { detectSandboxMode } from '../sandbox-probe';
import { prepareHostAccess, type HostAccess } from './host-access';
import { startHostProcess, type HostProcess } from './host-process';
import { createHostTaskRegistry } from './host-tasks';
import { createDirectRunner } from './direct-runner';
import { createRestartGuard } from './restart-guard';
import { createInitialSandboxStatus } from './host-manager-types';
import type {
  SandboxHostManager,
  SandboxHostManagerOptions,
  SandboxTaskResult,
} from './host-manager-types';

export type {
  SandboxHostManager,
  SandboxHostManagerOptions,
  SandboxTaskInput,
  SandboxTaskResult,
} from './host-manager-types';

/**
 * v5.2 工具宿主管理器：按需启动/回收宿主，沙箱模式直接以 AppContainer/Low IL 启动任务；
 * 任务流式回调、超时取消；沙箱启动失败标记 unavailable，不静默降级。
 */
export function createSandboxHostManager(
  options: SandboxHostManagerOptions,
): SandboxHostManager {
  const idleMs = options.idleMs ?? SANDBOX_HOST_IDLE_MS;
  const taskTimeoutMs = options.taskTimeoutMs ?? SANDBOX_TASK_TIMEOUT_MS;
  const restartLimit = options.restartLimit ?? SANDBOX_RESTART_LIMIT;
  const restartWindowMs = options.restartWindowMs ?? SANDBOX_RESTART_WINDOW_MS;
  const nodePath = options.nodePath ?? process.execPath;
  const hostCwd = options.hostCwd ?? join(tmpdir(), 'wbfm-sandbox-host');

  let child: HostProcess | null = null;
  let buffer = '';
  let intentionalClose = false;
  const restarts = createRestartGuard(restartLimit, restartWindowMs);
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let resolvedMode: SandboxEffectiveMode | null = null;
  let access: HostAccess | null = null;
  let status: SandboxStatus = createInitialSandboxStatus();

  function update(patch: Partial<SandboxStatus>): void {
    status = { ...status, ...patch };
  }

  function send(message: SandboxMessage): void {
    child?.writeLine(encodeSandboxMessage(message));
  }

  function scheduleIdle(): void {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      void shutdown('idle');
    }, idleMs);
    idleTimer.unref?.();
  }

  const tasks = createHostTaskRegistry({
    defaultTimeoutMs: taskTimeoutMs,
    mode: () => status.mode,
    send,
    onSettled: () => {
      update({ lastTaskAt: new Date().toISOString() });
      if (tasks.size() === 0) scheduleIdle();
    },
    onTimeout: () => {
      setTimeout(() => {
        void shutdown('reset');
      }, 2_000).unref?.();
    },
  });

  const direct = createDirectRunner({
    mode: () => status.mode,
    access: () => access,
    onTaskSettled: () => update({ lastTaskAt: new Date().toISOString() }),
  });

  function handleMessage(message: SandboxMessage): void {
    if (message.type === 'ready') {
      update({
        state: 'running',
        mode: message.mode,
        hostId: message.hostId,
        pid: message.pid,
        degraded: message.mode !== 'appcontainer',
        degradedReason:
          message.mode === 'appcontainer' ? null : (status.degradedReason ?? message.mode),
      });
      options.onAudit?.({ kind: 'sandbox_host_started', detail: { mode: message.mode, hostId: message.hostId, pid: message.pid } });
      return;
    }
    tasks.handleMessage(message);
  }

  function onExit(code: number | null): void {
    child = null;
    tasks.failAll(
      new ApiError('SANDBOX_PROTOCOL_ERROR', `沙箱宿主提前退出：${code ?? 'unknown'}`),
    );
    if (intentionalClose) {
      update({ state: 'stopped', hostId: null, pid: null });
      return;
    }
    const { restarts: count, exhausted } = restarts.record();
    if (exhausted) {
      update({
        state: 'unavailable',
        restarts: count,
        lastError: `宿主在 ${restartWindowMs}ms 内退出 ${count} 次`,
      });
      return;
    }
    update({ state: 'stopped', restarts: count, hostId: null, pid: null });
  }

  /** AppContainer 资源授权；失败返回不可用原因 */
  function prepareSandbox(mode: SandboxEffectiveMode): string | null {
    if (mode !== 'appcontainer') return null;
    const prepared = prepareHostAccess({
      hostPath: options.hostPath,
      nodePath,
      hostCwd,
      ...(options.profileName ? { profileName: options.profileName } : {}),
      ...(options.network === false ? { network: false } : {}),
      ...(options.authorizedRoots ? { authorizedRoots: options.authorizedRoots } : {}),
    });
    if (!prepared.ok) return prepared.error;
    access = prepared.access;
    return null;
  }

  async function start(): Promise<SandboxStatus> {
    if (status.state === 'running' && child) return status;
    if (status.state === 'unavailable') {
      throw new ApiError('SANDBOX_UNAVAILABLE', status.lastError ?? '沙箱宿主不可用');
    }
    if (!resolvedMode) {
      const detection = options.mode
        ? { mode: options.mode, reason: null }
        : detectSandboxMode();
      resolvedMode = detection.mode;
      update({ mode: detection.mode, degradedReason: detection.reason });
    }
    intentionalClose = false;
    buffer = '';
    update({ state: 'starting', lastError: null });
    try {
      mkdirSync(hostCwd, { recursive: true });
    } catch {
      const error = `无法创建宿主工作目录：${hostCwd}`;
      update({ state: 'unavailable', lastError: error });
      throw new ApiError('SANDBOX_UNAVAILABLE', error);
    }

    const prepareError = prepareSandbox(resolvedMode);
    if (prepareError) {
      update({ state: 'unavailable', lastError: prepareError });
      throw new ApiError('SANDBOX_UNAVAILABLE', prepareError);
    }

    // 沙箱模式：任务由管理器直接 CreateProcess 启动，不驻留宿主进程
    if (resolvedMode !== 'app_layer') {
      update({
        state: 'running',
        mode: resolvedMode,
        hostId: null,
        pid: null,
        degraded: resolvedMode !== 'appcontainer',
        degradedReason:
          resolvedMode === 'appcontainer' ? null : (status.degradedReason ?? resolvedMode),
      });
      options.onAudit?.({ kind: 'sandbox_host_started', detail: { mode: resolvedMode, direct: true } });
      return status;
    }
    const launched = startHostProcess(
      {
        nodePath,
        hostPath: options.hostPath,
        cwd: hostCwd,
        mode: resolvedMode,
        ...(access ? { profile: access.profile } : {}),
        ...(access ? { capabilitySids: access.capabilitySids } : {}),
      },
      {
        onStdout: (chunk) => {
          buffer += chunk;
          let index = buffer.indexOf('\n');
          while (index >= 0) {
            const line = buffer.slice(0, index);
            buffer = buffer.slice(index + 1);
            if (line.trim()) {
              try {
                handleMessage(decodeSandboxMessage(line));
              } catch (error) {
                update({ lastError: error instanceof Error ? error.message : String(error) });
              }
            }
            index = buffer.indexOf('\n');
          }
        },
        onStderr: (chunk) => update({ lastError: chunk.trim().slice(0, 300) }),
        onExit: (code) => onExit(code),
      },
    );
    if (!launched.ok) {
      update({ state: 'unavailable', lastError: launched.error });
      throw new ApiError('SANDBOX_UNAVAILABLE', launched.error);
    }
    child = launched.process;
    send({ type: 'hello', protocolVersion: SANDBOX_PROTOCOL_VERSION });
    const deadline = Date.now() + 5_000;
    while (status.state === 'starting' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (status.state !== 'running') {
      await shutdown('reset');
      throw new ApiError('SANDBOX_PROTOCOL_ERROR', '沙箱宿主启动超时');
    }
    return status;
  }

  async function shutdown(reason: 'idle' | 'quit' | 'reset' = 'quit'): Promise<void> {
    intentionalClose = true;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    const current = child;
    child = null;
    if (current) {
      for (const id of tasks.ids()) {
        try {
          current.writeLine(encodeSandboxMessage({ type: 'cancel', id }));
        } catch {
          // 管道已关闭：忽略
        }
      }
      current.kill();
    }
    tasks.failAll(new ApiError('SANDBOX_PROTOCOL_ERROR', `沙箱宿主已关闭：${reason}`));
    direct.cancelAll();
    options.onAudit?.({ kind: 'sandbox_host_stopped', detail: { reason } });
    update({ state: 'stopped', hostId: null, pid: null });
  }

  return {
    async ensureStarted() {
      return start();
    },

    async runTask(input): Promise<SandboxTaskResult> {
      await start();
      const syncError = access?.syncRoots() ?? null;
      if (syncError) update({ lastError: syncError });
      if (status.mode === 'appcontainer') access?.grantCommand(input.command);
      const timeoutMs = input.timeoutMs ?? taskTimeoutMs;
      const env =
        status.mode === 'app_layer'
          ? input.env
          : {
              SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
              USERPROFILE: process.env.USERPROFILE ?? '',
              LOCALAPPDATA: process.env.LOCALAPPDATA ?? '',
              APPDATA: process.env.APPDATA ?? '',
              PATH: process.env.PATH ?? '',
              ...(input.env ?? {}),
              TEMP: hostCwd,
              TMP: hostCwd,
            };
      if (status.mode !== 'app_layer') {
        return direct.run(input, timeoutMs, env);
      }
      return tasks.run({ ...input, ...(env ? { env } : {}) }, timeoutMs);
    },

    cancel(taskId) {
      tasks.cancel(taskId);
    },

    status() {
      return status;
    },

    shutdown,
  };
}
