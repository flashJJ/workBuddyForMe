/**
 * 沙箱任务直执行器（v5.2 M3）：管理器在 AppContainer / Low IL 下直接启动任务进程，
 * 负责并发任务的取消集合、超时与错误码映射。
 */
import { ApiError } from '@wbfm/shared/errors';
import type { SandboxEffectiveMode } from '@wbfm/shared/schemas';
import type { HostAccess } from './host-access';
import type { SandboxTaskInput, SandboxTaskResult } from './host-manager-types';
import { executeSandboxedTask } from './sandbox-exec';

export interface DirectRunnerOptions {
  mode(): SandboxEffectiveMode;
  access(): HostAccess | null;
  onTaskSettled(): void;
}

export interface DirectRunner {
  run(
    input: SandboxTaskInput,
    timeoutMs: number,
    env: Record<string, string> | undefined,
  ): Promise<SandboxTaskResult>;
  cancelAll(): void;
}

export function createDirectRunner(options: DirectRunnerOptions): DirectRunner {
  const active = new Set<() => void>();

  return {
    async run(input, timeoutMs, env) {
      const controller = new AbortController();
      const cancelTask = (): void => controller.abort();
      if (input.signal) {
        if (input.signal.aborted) controller.abort();
        else input.signal.addEventListener('abort', cancelTask, { once: true });
      }
      active.add(cancelTask);
      const startedAt = Date.now();
      try {
        const access = options.access();
        const result = await executeSandboxedTask({
          mode: options.mode() === 'low_integrity' ? 'low_integrity' : 'appcontainer',
          command: input.command,
          args: input.args,
          cwd: input.cwd,
          timeoutMs,
          ...(env ? { env } : {}),
          ...(input.stdin ? { stdin: input.stdin } : {}),
          ...(access ? { profile: access.profile } : {}),
          ...(access ? { capabilitySids: access.capabilitySids } : {}),
          ...(input.onStdout ? { onStdout: input.onStdout } : {}),
          ...(input.onStderr ? { onStderr: input.onStderr } : {}),
          ...(input.requestPermission ? { requestPermission: input.requestPermission } : {}),
          signal: controller.signal,
        });
        if (result.timedOut) {
          throw new ApiError('SANDBOX_TASK_TIMEOUT', `沙箱任务超时：${timeoutMs}ms`);
        }
        if (result.error) {
          throw new ApiError('SANDBOX_PROTOCOL_ERROR', result.error);
        }
        return {
          exitCode: result.exitCode,
          signal: null,
          durationMs: Date.now() - startedAt,
          mode: options.mode(),
          ...(result.cancelled ? { cancelled: true } : {}),
        };
      } finally {
        input.signal?.removeEventListener('abort', cancelTask);
        active.delete(cancelTask);
        options.onTaskSettled();
      }
    },

    cancelAll() {
      for (const cancelTask of [...active]) cancelTask();
      active.clear();
    },
  };
}
