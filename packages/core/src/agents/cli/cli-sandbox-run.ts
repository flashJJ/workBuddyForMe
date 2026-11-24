import type { SandboxTaskRunner } from '@wbfm/shared/schemas';
import type { SubagentProviderInput, SubagentProviderResult } from '../subagent/subagent-provider';
import {
  buildRunLine,
  CLI_MAX_DIAGNOSTICS,
  CLI_MAX_STDERR_BYTES,
  isFatalParseFailure,
  parseCliLine,
} from './cli-protocol';

/**
 * v5.2 M3：CLI 经沙箱宿主执行。
 * stdout/stderr 由宿主转发，解析与直连 spawn 路径保持同一份 CLI 协议；
 * permission 帧由宿主旁路审批并写回子进程，这里只负责观测。
 */

export interface SandboxCliRunOptions {
  executable: string;
  args: readonly string[];
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  maxOutputBytes: number;
  assertCwdAllowed?: (cwd: string) => void;
}

export function runCliInSandbox(
  sandbox: SandboxTaskRunner,
  options: SandboxCliRunOptions,
  input: SubagentProviderInput,
  signal?: AbortSignal,
): Promise<SubagentProviderResult> {
  if (options.assertCwdAllowed) {
    try {
      options.assertCwdAllowed(options.cwd);
    } catch (error) {
      return Promise.resolve({
        status: 'failed',
        summary: '',
        error: error instanceof Error ? error.message : String(error),
        errorCode: 'cwd_denied',
        outputBytes: 0,
      });
    }
  }

  return new Promise<SubagentProviderResult>((resolve) => {
    let settled = false;
    let outputBytes = 0;
    let stderr = '';
    let buffer = '';
    const deltas: string[] = [];
    const diagnostics: string[] = [];
    const abort = new AbortController();

    const summaryOf = (): string => deltas.join('').trim();
    const failed = (errorCode: string, message?: string): SubagentProviderResult => ({
      status: 'failed',
      summary: summaryOf().slice(0, 200),
      error: message ?? (stderr.trim() ? stderr.trim().slice(-500) : errorCode),
      errorCode,
      outputBytes,
    });

    const finish = (result: SubagentProviderResult): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      abort.abort();
      resolve({ ...result, outputBytes });
    };

    function onAbort(): void {
      finish({ status: 'cancelled', summary: summaryOf(), error: '用户取消' });
    }

    function handleLine(raw: string): void {
      const parsed = parseCliLine(raw);
      if (parsed.kind === 'empty') return;
      if (parsed.kind === 'invalid') {
        if (diagnostics.length < CLI_MAX_DIAGNOSTICS) diagnostics.push(parsed.reason);
        if (isFatalParseFailure(parsed)) finish(failed('protocol', parsed.reason));
        return;
      }
      const frame = parsed.frame;
      if (frame.type === 'delta') {
        deltas.push(frame.text);
        return;
      }
      if (frame.type === 'permission') return; // 宿主已透传审批
      if (frame.type === 'done') {
        finish({ status: 'done', summary: frame.summary?.trim() || summaryOf(), outputBytes });
        return;
      }
      finish(failed(frame.code ?? 'error', frame.message));
    }

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    void sandbox
      .run({
        command: options.executable,
        args: [...options.args],
        cwd: options.cwd,
        env: options.env,
        stdin: `${buildRunLine(input)}\n`,
        timeoutMs: options.timeoutMs,
        ...(input.sandboxDegradedConfirmed === true ? { allowDegraded: true } : {}),
        onStdout(chunk) {
          outputBytes += Buffer.byteLength(chunk, 'utf8');
          if (outputBytes > options.maxOutputBytes) {
            finish(failed('output_limit', `输出超过上限（${options.maxOutputBytes} 字节）`));
            return;
          }
          buffer += chunk;
          let index = buffer.indexOf('\n');
          while (!settled && index >= 0) {
            handleLine(buffer.slice(0, index));
            buffer = buffer.slice(index + 1);
            index = buffer.indexOf('\n');
          }
        },
        onStderr(chunk) {
          if (stderr.length >= CLI_MAX_STDERR_BYTES) return;
          stderr += chunk.slice(0, CLI_MAX_STDERR_BYTES - stderr.length);
        },
        ...(input.requestPermission
          ? {
              requestPermission: (request: unknown) =>
                input.requestPermission!(
                  request as { id: string; title: string; detail?: string },
                  abort.signal,
                ),
            }
          : {}),
        signal: abort.signal,
      })
      .then((outcome) => {
        if (settled) return;
        if (outcome.cancelled) {
          onAbort();
          return;
        }
        if (outcome.timedOut) {
          finish(failed('timeout', `超时（${options.timeoutMs}ms）`));
          return;
        }
        if (outcome.error) {
          finish(
            failed(
              outcome.errorCode ?? 'sandbox',
              outcome.error,
            ),
          );
          return;
        }
        if (outcome.exitCode === 0) {
          finish({ status: 'done', summary: summaryOf(), outputBytes });
          return;
        }
        finish(failed('exit', `子进程退出（code=${outcome.exitCode ?? 'null'}）`));
      })
      .catch((error: unknown) => {
        finish(failed('sandbox', error instanceof Error ? error.message : String(error)));
      });
  });
}
