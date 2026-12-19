/**
 * v7.10 Task 5：MCP 调用取消/超时/断连的错误与结果分类（stdio 与 HTTP 共用）。
 * 原则：未发送可证明 → cancelled；已发出后取消/超时/断连的写调用 → outcome_unknown，禁止自动重试。
 */

export type McpRequestErrorCode =
  | 'mcp_aborted'
  | 'mcp_cancelled'
  | 'mcp_timeout'
  | 'mcp_disconnected'
  | 'mcp_write_failed';

export class McpRequestError extends Error {
  readonly code: McpRequestErrorCode;
  /** 请求是否已写入传输（可能被服务器接收/执行）；false 表示可证明未发送 */
  readonly sent: boolean;

  constructor(code: McpRequestErrorCode, message: string, sent: boolean) {
    super(message);
    this.name = 'McpRequestError';
    this.code = code;
    this.sent = sent;
  }
}

export interface McpRequestOptions {
  /** 外部停止/取消信号；触发后发送 notifications/cancelled 并有界等待确认 */
  signal?: AbortSignal;
}

/** v7.10 Task 5：MCP 调用取消/副作用语义选项 */
export interface McpCallOptions {
  signal?: AbortSignal;
  /**
   * 工具是否可能产生副作用（写/危险工具缺省 true）。已发出后取消/超时/断连：
   * sideEffecting=true → outcome_unknown；只读工具可如实标 cancelled/failed。
   */
  sideEffecting?: boolean;
}

export type McpToolCallStatus = 'succeeded' | 'failed' | 'cancelled' | 'outcome_unknown';

export interface McpToolCallOutcome {
  ok: boolean;
  /** text content 聚合（供回灌模型） */
  output: string;
  isError: boolean;
  /** v7.10 Task 5：仅非常规成功时出现（取消/未知/失败分类） */
  status?: McpToolCallStatus;
  /** v7.10 Task 5：可能已产生副作用，结果未知（禁止自动重试） */
  outcomeUnknown?: boolean;
}

export interface McpToolCallOutcome {
  ok: boolean;
  /** text content 聚合（供回灌模型） */
  output: string;
  isError: boolean;
  /** v7.10 Task 5：仅非常规成功时出现（取消/未知/失败分类） */
  status?: McpToolCallStatus;
  /** v7.10 Task 5：可能已产生副作用，结果未知（禁止自动重试） */
  outcomeUnknown?: boolean;
}

/** 把传输/取消/超时/断连错误归类为 cancelled 或 outcome_unknown（写调用不可谎称未执行） */
export function classifyMcpCallFailure(
  error: unknown,
  options?: McpCallOptions,
): McpToolCallOutcome {
  const sideEffecting = options?.sideEffecting !== false;
  if (error instanceof McpRequestError) {
    if (error.code === 'mcp_aborted') {
      return {
        ok: false,
        isError: true,
        status: 'cancelled',
        output: 'MCP 工具调用已取消（请求未发送，未执行）。',
      };
    }
    if (!error.sent) {
      return {
        ok: false,
        isError: true,
        status: 'failed',
        output: `MCP 工具调用失败（请求未发送）：${error.message}`,
      };
    }
    if (
      error.code === 'mcp_cancelled' ||
      error.code === 'mcp_timeout' ||
      error.code === 'mcp_disconnected'
    ) {
      if (sideEffecting) {
        return {
          ok: false,
          isError: true,
          status: 'outcome_unknown',
          outcomeUnknown: true,
          output: `MCP 写调用结果未知（${error.message}；请求可能已生效，不会自动重试）。`,
        };
      }
      return {
        ok: false,
        isError: true,
        status: error.code === 'mcp_cancelled' ? 'cancelled' : 'failed',
        output: `MCP 只读调用${error.code === 'mcp_cancelled' ? '已取消' : '失败'}：${error.message}`,
      };
    }
    return { ok: false, isError: true, status: 'failed', output: `MCP 工具调用失败：${error.message}` };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, isError: true, status: 'failed', output: `MCP 工具调用失败：${message}` };
}
