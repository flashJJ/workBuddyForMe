import { McpRequestError } from './result';

/**
 * v7.10 Task 5：单次 HTTP 请求的取消/超时包装（从 http-transport 外迁守行数门禁）。
 * - 发出前已取消 → mcp_aborted（sent=false）；
 * - 已发出后取消 → 调 onCancel（发送 notifications/cancelled）并在宽限内等响应；
 *   宽限内真实响应优先返回，否则 abort 并抛 mcp_cancelled（sent=true）；
 * - 超时 → mcp_timeout（sent=true）。
 */
export interface HttpCancelAttemptInput {
  method: string;
  timeoutMs: number;
  cancelGraceMs: number;
  signal?: AbortSignal;
  send: (signal: AbortSignal) => Promise<Response>;
  onCancel: () => void;
}

export async function fetchWithCancel(input: HttpCancelAttemptInput): Promise<Response> {
  const { method, timeoutMs, cancelGraceMs, signal, send, onCancel } = input;
  if (signal?.aborted) {
    throw new McpRequestError('mcp_aborted', `MCP HTTP 请求 ${method} 已取消（未发送）`, false);
  }
  const controller = new AbortController();
  let abortedBySignal = false;
  let graceTimer: NodeJS.Timeout | undefined;
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  const onAbort = () => {
    if (abortedBySignal) return;
    abortedBySignal = true;
    clearTimeout(timer);
    onCancel();
    graceTimer = setTimeout(() => controller.abort(), cancelGraceMs);
  };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await send(controller.signal);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      if (abortedBySignal) {
        throw new McpRequestError(
          'mcp_cancelled',
          `MCP HTTP 请求 ${method} 未在宽限期内获得服务端确认`,
          true,
        );
      }
      throw new McpRequestError(
        'mcp_timeout',
        `MCP HTTP 请求 ${method} 超时（${Math.round(timeoutMs / 1000)}s）`,
        true,
      );
    }
    if (abortedBySignal && !(error instanceof McpRequestError)) {
      throw new McpRequestError('mcp_cancelled', `MCP HTTP 请求 ${method} 取消后结果未确认`, true);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (graceTimer) clearTimeout(graceTimer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}
