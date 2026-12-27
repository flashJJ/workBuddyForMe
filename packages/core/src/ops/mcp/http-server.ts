import type { ServiceDeps } from '../../services/base/deps';
import { buildOpsMcpManifest, invokeOpsMcpTool } from './adapter';

/**
 * v7.63：Ops MCP 对外端点的 JSON-RPC 分发（传输无关，Web 路由负责环回/令牌/客户端头/限流）。
 * 工具清单与调用全部复用注册表与 invokeOpsMcpTool（同一运行时/令牌/审计 source=mcp:<client>）。
 */

export interface OpsMcpJsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

export interface OpsMcpJsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function rpcError(id: string | number | null, code: number, message: string): OpsMcpJsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

export async function handleOpsMcpJsonRpc(
  deps: ServiceDeps,
  clientId: string,
  message: OpsMcpJsonRpcRequest,
): Promise<OpsMcpJsonRpcResponse | null> {
  const id =
    typeof message?.id === 'string' || typeof message?.id === 'number' ? message.id : null;
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(id, -32600, '无效的 JSON-RPC 请求');
  }
  const method = message.method;
  if (method === 'notifications/initialized') return null;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'wbfm-ops', version: '1.0.0' },
      },
    };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: buildOpsMcpManifest() };
  }
  if (method === 'tools/call') {
    const params = asRecord(message.params);
    const name = typeof params.name === 'string' ? params.name.trim() : '';
    if (!name) return rpcError(id, -32602, '缺少工具名 name');
    const rawArgs = { ...asRecord(params.arguments) };
    const confirmToken =
      typeof rawArgs.confirmToken === 'string' ? rawArgs.confirmToken : undefined;
    if (confirmToken) delete rawArgs.confirmToken;
    const result = await invokeOpsMcpTool(deps, {
      clientId,
      toolName: name,
      args: rawArgs,
      ...(confirmToken ? { confirmToken } : {}),
    });
    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
        isError: !result.ok,
      },
    };
  }
  return rpcError(id, -32601, `未知方法：${method}`);
}
