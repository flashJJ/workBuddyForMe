/**
 * 宿主任务注册表（v5.2 M3）：任务 id、超时、取消、流式回调与权限帧转发。
 * 与宿主生命周期解耦，便于管理器控制行数并把「任务」语义集中在一处。
 */
import { randomUUID } from 'node:crypto';
import { ApiError } from '@wbfm/shared/errors';
import type { SandboxEffectiveMode } from '@wbfm/shared/schemas';
import type { SandboxMessage } from '../protocol';
import type { SandboxTaskInput, SandboxTaskResult } from './host-manager-types';

interface PendingTask {
  resolve: (result: SandboxTaskResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  startedAt: number;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  requestPermission?: (request: unknown) => Promise<boolean>;
  onAbort?: () => void;
  signal?: AbortSignal;
}

export interface HostTaskRegistryOptions {
  defaultTimeoutMs: number;
  mode(): SandboxEffectiveMode;
  send(message: SandboxMessage): void;
  /** 任务收敛（成功/失败/取消）后：刷新 lastTaskAt、安排空闲回收 */
  onSettled(): void;
  /** 任务超时：管理器负责重置宿主 */
  onTimeout(): void;
}

export interface HostTaskRegistry {
  run(input: SandboxTaskInput, timeoutMs: number): Promise<SandboxTaskResult>;
  handleMessage(message: SandboxMessage): boolean;
  cancel(id: string): void;
  ids(): string[];
  failAll(error: Error): void;
  size(): number;
}

export function createHostTaskRegistry(
  options: HostTaskRegistryOptions,
): HostTaskRegistry {
  const pending = new Map<string, PendingTask>();

  function detach(task: PendingTask): void {
    clearTimeout(task.timer);
    if (task.signal && task.onAbort) task.signal.removeEventListener('abort', task.onAbort);
  }

  function handleMessage(message: SandboxMessage): boolean {
    if (message.type === 'stdout') {
      pending.get(message.id)?.onStdout?.(message.chunk);
      return true;
    }
    if (message.type === 'stderr') {
      pending.get(message.id)?.onStderr?.(message.chunk);
      return true;
    }
    if (message.type === 'permission') {
      const task = pending.get(message.id);
      if (!task?.requestPermission) {
        options.send({ type: 'permissionResult', id: message.id, allow: false });
        return true;
      }
      void task
        .requestPermission(message.request)
        .then((allow) => options.send({ type: 'permissionResult', id: message.id, allow }))
        .catch(() =>
          options.send({ type: 'permissionResult', id: message.id, allow: false }),
        );
      return true;
    }
    if (message.type === 'done') {
      const task = pending.get(message.id);
      if (!task) return true;
      detach(task);
      pending.delete(message.id);
      task.resolve({
        exitCode: message.exitCode,
        signal: message.signal,
        durationMs: message.durationMs,
        mode: options.mode(),
      });
      options.onSettled();
      return true;
    }
    return false;
  }

  return {
    run(input, timeoutMs) {
      const id = randomUUID();
      return new Promise<SandboxTaskResult>((resolve, reject) => {
        const startedAt = Date.now();
        const timer = setTimeout(() => {
          options.send({ type: 'cancel', id });
          pending.delete(id);
          options.onTimeout();
          reject(new ApiError('SANDBOX_TASK_TIMEOUT', `沙箱任务超时：${timeoutMs}ms`));
        }, timeoutMs);
        const onAbort = (): void => {
          options.send({ type: 'cancel', id });
          clearTimeout(timer);
          if (!pending.delete(id)) return;
          options.onSettled();
          resolve({
            exitCode: null,
            signal: null,
            durationMs: Date.now() - startedAt,
            mode: options.mode(),
            cancelled: true,
          });
        };
        pending.set(id, {
          resolve,
          reject,
          timer,
          startedAt,
          ...(input.onStdout ? { onStdout: input.onStdout } : {}),
          ...(input.onStderr ? { onStderr: input.onStderr } : {}),
          ...(input.requestPermission ? { requestPermission: input.requestPermission } : {}),
          ...(input.signal ? { signal: input.signal, onAbort } : {}),
        });
        if (input.signal?.aborted) {
          onAbort();
          return;
        }
        input.signal?.addEventListener('abort', onAbort, { once: true });
        input.onStarted?.(id);
        options.send({
          type: 'task',
          id,
          kind: input.kind,
          command: input.command,
          args: input.args,
          cwd: input.cwd,
          timeoutMs,
          ...(input.env ? { env: input.env } : {}),
          ...(input.stdin ? { stdin: input.stdin } : {}),
        });
      });
    },

    handleMessage,

    cancel(id) {
      options.send({ type: 'cancel', id });
    },

    ids() {
      return [...pending.keys()];
    },

    failAll(error) {
      for (const [id, task] of pending) {
        detach(task);
        pending.delete(id);
        task.reject(error);
      }
    },

    size() {
      return pending.size;
    },
  };
}
