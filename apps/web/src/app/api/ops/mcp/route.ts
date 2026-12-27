import {
  handleOpsMcpJsonRpc,
  readOpsMcpEndpointConfig,
  type OpsMcpJsonRpcRequest,
} from '@wbfm/core/ops';
import { getServices } from '@/lib/server/container';
import { assertLoopbackHost, checkPetRateLimit } from '@/lib/server/pet';
import { readJsonBody } from '@/lib/server/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;

function errorResponse(code: string, status: number, extra?: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: code }), {
    status,
    headers: { ...JSON_HEADERS, ...(extra ?? {}) },
  });
}

/**
 * v7.63：对外 Ops MCP 端点（JSON-RPC 2.0）。
 * 启用条件：settings KV `ops-mcp` 同时配置 allowedClients 与 token（≥16 字符），否则 404；
 * 鉴权：环回 Host + `Authorization: Bearer <token>` + `x-ops-mcp-client: <clientId>`（须在 allowedClients 内）；
 * 工具清单与调用复用注册表/invokeOpsMcpTool（审计 source=mcp:<clientId>，读写同一确认令牌协议）。
 */
export async function POST(request: Request): Promise<Response> {
  try {
    assertLoopbackHost(request);
  } catch {
    return errorResponse('forbidden_host', 403);
  }
  const { deps } = getServices();
  const config = readOpsMcpEndpointConfig(deps.db);
  if (!config.token || config.allowedClients.length === 0) return errorResponse('not_found', 404);
  if (request.headers.get('authorization') !== `Bearer ${config.token}`) {
    return errorResponse('unauthorized', 401);
  }
  const clientId = (request.headers.get('x-ops-mcp-client') ?? '').trim();
  if (!clientId || !config.allowedClients.includes(clientId)) {
    return errorResponse('forbidden_client', 403);
  }
  const decision = checkPetRateLimit(`ops-mcp:${clientId}`, 60);
  if (!decision.allowed) {
    return errorResponse('rate_limited', 429, { 'retry-after': String(decision.retryAfterSec) });
  }
  let body: unknown;
  try {
    body = await readJsonBody(request);
  } catch {
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: '解析错误' } }),
      { status: 400, headers: JSON_HEADERS },
    );
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: '无效的 JSON-RPC 请求' } }),
      { status: 400, headers: JSON_HEADERS },
    );
  }
  const response = await handleOpsMcpJsonRpc(deps, clientId, body as OpsMcpJsonRpcRequest);
  if (!response) return new Response(null, { status: 204 });
  return new Response(JSON.stringify(response), { status: 200, headers: JSON_HEADERS });
}
