import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ApiError } from '@wbfm/shared/errors';
import {
  SANDBOX_HOST_IDLE_MS,
  SANDBOX_PROTOCOL_VERSION,
  SANDBOX_RESTART_LIMIT,
  SANDBOX_RESTART_WINDOW_MS,
  SANDBOX_TASK_TIMEOUT_MS,
} from '@wbfm/shared/constants';
import type { SandboxStatus } from '@wbfm/shared/schemas';
import { decodeSandboxMessage, encodeSandboxMessage, type SandboxMessage } from './protocol';
import type {
  SandboxHostManager,
  SandboxHostManagerOptions,
  SandboxTaskInput,
  SandboxTaskResult,
} from './host-manager-types';

export type {
  SandboxHostManager,
  SandboxHostManagerOptions,
  SandboxTaskInput,
  SandboxTaskResult,
} from './host-manager-types';

/**
 * v5.2 工具宿主管理器（M1：普通 spawn 打通协议；M2 再接 AppContainer）。
 * - 按需启动、空闲回收、崩溃限次重启；
 * - 任务 stdout/stderr 流式回调，超时取消并终止进程树；
 * - cwd 校验与审计由调用方/M5 接入。
 */

interface PendingTask {
  resolve: (result: SandboxTaskResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  requestPermission?: (request: unknown) => Promise<boolean>;
}

export function createSandboxHostManager(
  options: SandboxHostManagerOptions,
): SandboxHostManager {
  const idleMs = options.idleMs ?? SANDBOX_HOST_IDLE_MS;
  const taskTimeoutMs = options.taskTimeoutMs ?? SANDBOX_TASK_TIMEOUT_MS;
  const restartLimit = options.restartLimit ?? SANDBOX_RESTART_LIMIT;
  const restartWindowMs = options.restartWindowMs ?? SANDBOX_RESTART_WINDOW_MS;
  const nodePath = options.nodePath ?? process.execPath;

  let child: ChildProcess | null = null;
  let buffer = '';
  let intentionalClose = false;
  let restartTimestamps: number[] = [];
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const pending = new Map<string, PendingTask>();
  let status: SandboxStatus = {
    state: 'stopped',
    mode: 'app_layer',
    degraded: false,
    degradedReason: null,
    hostId: null,
    pid: null,
    lastTaskAt: null,
    lastError: null,
    restarts: 0,
  };

  function update(patch: Partial<SandboxStatus>): void {
    status = { ...status, ...patch };
  }

  function send(message: SandboxMessage): void {
    child?.stdin?.write(encodeSandboxMessage(message));
  }

  function failPending(error: Error): void {
    for (const [id, task] of pending) {
      clearTimeout(task.timer);
      pending.delete(id);
      task.reject(error);
    }
  }

  function scheduleIdle(): void {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      void shutdown('idle');
    }, idleMs);
    idleTimer.unref?.();
  }

  function handleMessage(message: SandboxMessage): void {
    if (message.type === 'ready') {
      update({
        state: 'running',
        mode: message.mode,
        hostId: message.hostId,
        pid: message.pid,
        degraded: message.mode !== 'appcontainer',
        degradedReason: message.mode === 'appcontainer' ? null : message.mode,
      });
      return;
    }
    if (message.type === 'stdout') {
      pending.get(message.id)?.onStdout?.(message.chunk);
      return;
    }
    if (message.type === 'stderr') {
      pending.get(message.id)?.onStderr?.(message.chunk);
      return;
    }
    if (message.type === 'permission') {
      const task = pending.get(message.id);
      if (!task?.requestPermission) {
        send({ type: 'permissionResult', id: message.id, allow: false });
        return;
      }
      void task.requestPermission(message.request).then((allow) => {
        send({ type: 'permissionResult', id: message.id, allow });
      });
      return;
    }
    if (message.type === 'done') {
      const task = pending.get(message.id);
      if (!task) return;
      clearTimeout(task.timer);
      pending.delete(message.id);
      update({ lastTaskAt: new Date().toISOString() });
      task.resolve({
        exitCode: message.exitCode,
        signal: message.signal,
        durationMs: message.durationMs,
        mode: status.mode,
      });
      if (pending.size === 0) scheduleIdle();
    }
  }

  function onExit(code: number | null): void {
    child = null;
    failPending(new ApiError('SANDBOX_PROTOCOL_ERROR', `沙箱宿主提前退出：${code ?? 'unknown'}`));
    if (intentionalClose) {
      update({ state: 'stopped', hostId: null, pid: null });
      return;
    }
    const now = Date.now();
    restartTimestamps = restartTimestamps.filter((ts) => now - ts < restartWindowMs);
    restartTimestamps.push(now);
    const restarts = restartTimestamps.length;
    if (restarts >= restartLimit) {
      update({
        state: 'unavailable',
        restarts,
        lastError: `宿主在 ${restartWindowMs}ms 内退出 ${restarts} 次`,
      });
      return;
    }
    update({ state: 'stopped', restarts, hostId: null, pid: null });
  }

  async function start(): Promise<SandboxStatus> {
    if (status.state === 'running' && child) return status;
    if (status.state === 'unavailable') {
      throw new ApiError('SANDBOX_UNAVAILABLE', status.lastError ?? '沙箱宿主不可用');
    }
    intentionalClose = false;
    buffer = '';
    update({ state: 'starting', lastError: null });
    const spawned = spawn(nodePath, [options.hostPath, '--host'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', WBFM_SANDBOX_MODE: 'app_layer' },
    });
    child = spawned;
    spawned.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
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
    });
    spawned.stderr?.on('data', (chunk: Buffer) => {
      update({ lastError: chunk.toString('utf8').trim().slice(0, 300) });
    });
    spawned.on('close', (code) => onExit(code));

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
      for (const id of pending.keys()) {
        try {
          current.stdin?.write(encodeSandboxMessage({ type: 'cancel', id }));
        } catch {
          // 管道已关闭：忽略
        }
      }
      if (process.platform === 'win32' && current.pid) {
        spawn('taskkill', ['/pid', String(current.pid), '/T', '/F'], { windowsHide: true });
      } else {
        current.kill('SIGTERM');
      }
    }
    failPending(new ApiError('SANDBOX_PROTOCOL_ERROR', `沙箱宿主已关闭：${reason}`));
    update({ state: 'stopped', hostId: null, pid: null });
  }

  return {
    async ensureStarted() {
      return start();
    },

    async runTask(input) {
      await start();
      const id = randomUUID();
      const timeoutMs = input.timeoutMs ?? taskTimeoutMs;
      return new Promise<SandboxTaskResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          send({ type: 'cancel', id });
          setTimeout(() => {
            void shutdown('reset');
          }, 2_000).unref?.();
          pending.delete(id);
          reject(new ApiError('SANDBOX_TASK_TIMEOUT', `沙箱任务超时：${timeoutMs}ms`));
        }, timeoutMs);
        pending.set(id, {
          resolve,
          reject,
          timer,
          ...(input.onStdout ? { onStdout: input.onStdout } : {}),
          ...(input.onStderr ? { onStderr: input.onStderr } : {}),
          ...(input.requestPermission ? { requestPermission: input.requestPermission } : {}),
        });
        send({
          type: 'task',
          id,
          kind: input.kind,
          command: input.command,
          args: input.args,
          cwd: input.cwd,
          timeoutMs,
        });
      });
    },

    cancel(taskId) {
      send({ type: 'cancel', id: taskId });
    },

    status() {
      return status;
    },

    shutdown,
  };
}
