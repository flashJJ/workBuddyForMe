/**
 * v5.7 Pet MCP → 桌面控制通道客户端。
 *
 * 发现文件沿用 computer-channel.json；鉴权用 pet-endpoints.json 里的独立 token。
 * 未启用/无 token/通道缺失统一抛 ChannelUnavailableError，由 MCP 层转成工具错误。
 */
import fs from 'node:fs';
import { resolveDataPath } from '@wbfm/config';
import {
  COMPUTER_CHANNEL_FILE,
  INTERNAL_CONTROL_TOKEN_HEADER,
  computerChannelInfoSchema,
  petCommandResponseSchema,
  petCommandRequestSchema,
  petStatusResponseSchema,
  type ComputerChannelInfo,
  type PetCommandRequest,
  type PetCommandResponse,
  type PetStatusResponse,
} from '@wbfm/shared/schemas';
import { ChannelUnavailableError } from '../computer/channel-client';
import { getInternalControlToken } from '../computer/internal/internal-control';
import { readPetEndpoints } from './endpoints-store';

export interface PetChannelClient {
  /** 通道发现文件缺失/损坏返回 null */
  getInfo(): ComputerChannelInfo | null;
  /** Pet MCP 已启用且 token 合法时返回 token，否则 null */
  getToken(): string | null;
  status(signal?: AbortSignal): Promise<PetStatusResponse>;
  command(request: PetCommandRequest, signal?: AbortSignal): Promise<PetCommandResponse>;
}

export interface PetChannelClientOptions {
  infoPath?: string;
  endpointsPath?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** 内部调用凭证（缺省读进程内部凭证；显式 null 关闭回退）；外部 Pet MCP 开关关闭时用于内部命令 */
  internalToken?: string | null;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export function createPetChannelClient(options: PetChannelClientOptions = {}): PetChannelClient {
  const infoPath = options.infoPath ?? resolveDataPath(COMPUTER_CHANNEL_FILE);
  const endpointsPath = options.endpointsPath ?? resolveDataPath('pet-endpoints.json');
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  function getInfo(): ComputerChannelInfo | null {
    try {
      const parsed = computerChannelInfoSchema.safeParse(
        JSON.parse(fs.readFileSync(infoPath, 'utf8')),
      );
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  function getToken(): string | null {
    const mcp = readPetEndpoints(endpointsPath).mcp;
    return mcp.enabled && mcp.token.length > 0 ? mcp.token : null;
  }

  async function post<T>(route: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const info = getInfo();
    if (!info) throw new ChannelUnavailableError('未检测到桌面端控制通道（发现文件缺失或无效）');
    const token = getToken();
    let authHeaders: Record<string, string>;
    if (token) {
      authHeaders = { authorization: `Bearer ${token}` };
    } else {
      const internalToken = options.internalToken === undefined
        ? getInternalControlToken()
        : options.internalToken;
      if (!internalToken) throw new ChannelUnavailableError('Pet MCP 未启用或 token 缺失');
      // 内部调用方（web 服务端对话工具/导演台）：computer Bearer + 内部凭证，不依赖外部 Pet MCP 开关
      authHeaders = {
        authorization: `Bearer ${info.token}`,
        [INTERNAL_CONTROL_TOKEN_HEADER]: internalToken,
      };
    }
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await doFetch(`${info.url}${route}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify(body ?? {}),
        signal: combined,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new ChannelUnavailableError(`控制通道请求失败：${detail}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new ChannelUnavailableError(`控制通道返回 HTTP ${res.status}：${text.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }

  return {
    getInfo,
    getToken,
    async status(signal) {
      return petStatusResponseSchema.parse(await post('/pet/status', {}, signal));
    },
    async command(request, signal) {
      const payload = petCommandRequestSchema.parse(request);
      return petCommandResponseSchema.parse(await post('/pet/command', payload, signal));
    },
  };
}
