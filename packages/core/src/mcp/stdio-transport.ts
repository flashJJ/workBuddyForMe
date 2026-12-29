import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { MCP_CANCEL_GRACE_MS } from '@wbfm/shared/constants';
import {
  decodeMessage,
  encodeMessage,
  isResponse,
  type JsonRpcId,
  type JsonRpcMessage,
  type JsonRpcResponse,
} from './jsonrpc';
import { McpRequestError } from './call/result';
import { buildSpawnCommand, buildStdioEnv } from './call/stdio-spawn';
import { LineDecoder } from './line-decoder';
import {
  nextRequestId,
  stopStdioChild,
  type PendingRequest,
  type StdioTransport,
  type StdioTransportOptions,
} from './stdio/stdio-support';

export { LineDecoder };
export { buildSpawnCommand } from './call/stdio-spawn';
export type { StdioTransportOptions, StdioTransport } from './stdio/stdio-support';

export function spawnStdioTransport(options: StdioTransportOptions): StdioTransport {
  const { file, args, windowsVerbatimArguments } = buildSpawnCommand(
    options.command,
    options.args ?? [],
  );
  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(file, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildStdioEnv(options.env ?? {}),
      windowsHide: true,
      windowsVerbatimArguments,
    }) as ChildProcessWithoutNullStreams;
  } catch (error) {
    // spawn 同步失败（命令不存在等）：转成 onClose 语义，让上层记录失败原因
    options.onClose?.({ code: -1, signal: null });
    throw error;
  }

  const pending = new Map<JsonRpcId, PendingRequest>();
  const decoder = new LineDecoder(options.maxLineChars);
  const cancelGraceMs =
    Number.isFinite(options.cancelGraceMs) && (options.cancelGraceMs as number) >= 0
      ? (options.cancelGraceMs as number)
      : MCP_CANCEL_GRACE_MS;
  let closed = false;
  let stopped = false;
  let messageHandler: ((message: JsonRpcMessage) => void) | null = null;

  /** v7.10 Task 5：MCP 取消通知（best-effort；服务端忽略时由有界宽限收敛） */
  const writeCancel = (requestId: JsonRpcId, reason: string): void => {
    if (closed || !child.stdin.writable) return;
    try {
      child.stdin.write(
        encodeMessage({
          jsonrpc: '2.0',
          method: 'notifications/cancelled',
          params: { requestId, reason },
        }),
      );
    } catch {
      // 取消通知写入失败不阻断本地停止
    }
  };

  const failAllPending = (message: string) => {
    for (const entry of [...pending.values()]) {
      entry.reject(new McpRequestError('mcp_disconnected', message, true));
    }
    pending.clear();
  };

  const handleLine = (line: string) => {
    const message = decodeMessage(line);
    if (!message) return;
    if (isResponse(message)) {
      // id=null（服务端解析失败帧）无法匹配挂起请求：客户端忽略即可
      if (message.id === null) return;
      const entry = pending.get(message.id);
      if (entry) entry.resolve(message);
      return;
    }
    messageHandler?.(message);
  };

  let outputOverflowed = false;
  child.stdout.on('data', (chunk: Buffer) => {
    if (outputOverflowed) return;
    try {
      for (const line of decoder.push(chunk)) handleLine(line);
    } catch (error) {
      outputOverflowed = true;
      failAllPending(error instanceof Error ? error.message : 'MCP 输出超过单行上限');
      void stopStdioChild(child);
    }
  });
  child.stdout.on('end', () => {
    if (outputOverflowed) return;
    for (const line of decoder.end()) handleLine(line);
  });
  // 子进程退出后写 stdin 会触发 EPIPE：没有 error 监听时属未处理事件，会拖垮宿主进程
  child.stdin.on('error', (error) => {
    if (!closed) failAllPending(`MCP stdin 写入失败：${error.message}`);
  });
  // 读端错误同理：只终止本轮读取，关闭事件会统一收尾
  child.stdout.on('error', () => undefined);
  child.stderr.on('error', () => undefined);
  child.stderr.on('data', (chunk: Buffer) => {
    for (const line of chunk.toString('utf8').split('\n')) {
      const trimmed = line.trim();
      if (trimmed) options.onStderr?.(trimmed);
    }
  });

  child.on('error', (error) => {
    if (!closed) failAllPending(`MCP 进程异常：${error.message}`);
  });
  child.on('close', (code, signal) => {
    closed = true;
    failAllPending(stopped ? 'MCP 进程已停止' : `MCP 进程意外退出（code=${code ?? 'null'}）`);
    options.onClose?.({ code, signal });
  });

  return {
    setMessageHandler(handler) {
      messageHandler = handler;
    },

    async request(method, params, timeoutMs, options) {
      if (closed || !child.stdin.writable) {
        throw new McpRequestError('mcp_disconnected', 'MCP 进程未运行', false);
      }
      const signal = options?.signal;
      if (signal?.aborted) {
        throw new McpRequestError('mcp_aborted', `MCP 请求 ${method} 已取消（未发送）`, false);
      }
      const id = nextRequestId();
      const message = encodeMessage({ jsonrpc: '2.0', id, method, params });
      return new Promise<JsonRpcResponse>((resolve, reject) => {
        let settled = false;
        const state: {
          timer?: NodeJS.Timeout;
          graceTimer?: NodeJS.Timeout;
          onAbort?: () => void;
        } = {};
        const dispose = () => {
          if (state.timer) clearTimeout(state.timer);
          if (state.graceTimer) clearTimeout(state.graceTimer);
          if (state.onAbort) signal?.removeEventListener('abort', state.onAbort);
        };
        const finish = (settle: () => void) => {
          if (settled) return;
          settled = true;
          pending.delete(id);
          dispose();
          settle();
        };
        state.timer = setTimeout(() => {
          finish(() =>
            reject(
              new McpRequestError(
                'mcp_timeout',
                `MCP 请求 ${method} 超时（${Math.round(timeoutMs / 1000)}s）`,
                true,
              ),
            ),
          );
        }, timeoutMs);
        state.onAbort = () => {
          if (settled) return;
          // 已发出请求：发取消通知并在有界宽限内等待服务端响应（真实响应优先）
          if (state.timer) clearTimeout(state.timer);
          writeCancel(id, 'client_cancelled');
          state.graceTimer = setTimeout(() => {
            finish(() =>
              reject(
                new McpRequestError(
                  'mcp_cancelled',
                  `MCP 请求 ${method} 未在宽限期内获得服务端确认`,
                  true,
                ),
              ),
            );
          }, cancelGraceMs);
        };
        pending.set(id, {
          requestId: id,
          resolve: (response) => finish(() => resolve(response)),
          reject: (error) => finish(() => reject(error)),
          dispose,
        });
        if (signal) signal.addEventListener('abort', state.onAbort, { once: true });
        child.stdin.write(message, (error) => {
          if (error) {
            finish(() =>
              reject(new McpRequestError('mcp_write_failed', `MCP 请求写入失败：${error.message}`, false)),
            );
          }
        });
      });
    },

    notify(method, params) {
      if (closed || !child.stdin.writable) return;
      child.stdin.write(encodeMessage(params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params }));
    },

    respond(id, result) {
      if (closed || !child.stdin.writable) return;
      child.stdin.write(encodeMessage({ jsonrpc: '2.0', id, result }));
    },

    respondError(id, code, message) {
      if (closed || !child.stdin.writable) return;
      child.stdin.write(encodeMessage({ jsonrpc: '2.0', id, error: { code, message } }));
    },

    isAlive() {
      return !closed && child.exitCode === null && child.signalCode === null;
    },

    async stop() {
      if (closed) return;
      stopped = true;
      await stopStdioChild(child);
    },
  };
}
