import {
  createPetChannelClient,
  createPetProgramService,
  getSharedApproachTargetRefStore,
} from '@wbfm/core/pet';
import { computerObservationProvider } from '@wbfm/core/tools';
import { PET_PERFORM_REQUEST_TIMEOUT_MS } from '@wbfm/shared/pet';
import {
  createPetMcpContext,
  handleMcpMessage,
  JSON_RPC_ERRORS,
  type JsonRpcMessage,
} from '@wbfm/core/mcp';
import { readJsonBody } from '@/lib/server/validation';
import { getServices } from '@/lib/server/container';
import { getCurrentPetCapabilityManifest } from '@/features/pet/capabilities';
import {
  assertLoopbackHost,
  authenticatePetEndpoint,
  checkPetRateLimit,
} from '@/lib/server/pet';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;

function errorResponse(code: string, status: number, extra?: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: code }), {
    status,
    headers: { ...JSON_HEADERS, ...(extra ?? {}) },
  });
}

function rpcError(id: string | number | null, code: number, message: string, status = 400): Response {
  const body = { jsonrpc: '2.0' as const, id, error: { code, message } };
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/**
 * POST /api/pet/mcp：Pet MCP（7 工具）本机端点。
 * 独立 Bearer（pet-endpoints.json）；未启用 404、token 无效 401、超限 429。
 */
export async function POST(request: Request): Promise<Response> {
  try {
    assertLoopbackHost(request);
  } catch {
    return errorResponse('forbidden_host', 403);
  }
  let token: string;
  try {
    token = authenticatePetEndpoint(request, 'mcp').token;
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404) return errorResponse('not_found', 404);
    return errorResponse('unauthorized', 401);
  }
  const decision = checkPetRateLimit(`pet-mcp:${token.slice(0, 8)}`);
  if (!decision.allowed) {
    return errorResponse('rate_limited', 429, { 'retry-after': String(decision.retryAfterSec) });
  }

  let message: JsonRpcMessage;
  try {
    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return rpcError(null, JSON_RPC_ERRORS.PARSE_ERROR, '请求体不是合法的 JSON-RPC 对象');
    }
    message = body as JsonRpcMessage;
  } catch {
    return rpcError(null, JSON_RPC_ERRORS.PARSE_ERROR, '请求体不是合法的 JSON');
  }

  const client = createPetChannelClient({ timeoutMs: PET_PERFORM_REQUEST_TIMEOUT_MS });
  if (!client.getInfo()) {
    return errorResponse('channel_unavailable', 503);
  }
  const context = createPetMcpContext({
    client,
    approachTargetRefs: getSharedApproachTargetRefStore(computerObservationProvider.registry),
    capabilities: () => getCurrentPetCapabilityManifest({
      motions: getServices().motions,
      client,
    }),
    // M3b：节目存 meta KV，服务无内部缓存，这里按请求取同一份数据
    programs: createPetProgramService({ db: getServices().db }),
  });
  const response = await handleMcpMessage(message, context);
  if (!response) return new Response(null, { status: 204 });
  return new Response(JSON.stringify(response), { status: 200, headers: JSON_HEADERS });
}
