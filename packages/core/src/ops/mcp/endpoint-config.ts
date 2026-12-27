import { createSettingsRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../services/base/deps';

/** v7.63：Ops MCP 端点配置（从 adapter 拆出，避免命令模块引入运行时环；token 仅服务端读取） */

export function readAllowedOpsMcpClients(db: ServiceDeps['db']): string[] {
  const raw = createSettingsRepository(db).getJson<unknown>('ops-mcp', {});
  const list =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as { allowedClients?: unknown }).allowedClients
      : [];
  return Array.isArray(list)
    ? list.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
    : [];
}

export function isOpsMcpClientAllowed(db: ServiceDeps['db'], clientId: string): boolean {
  const id = clientId.trim();
  return id.length > 0 && readAllowedOpsMcpClients(db).includes(id);
}

export interface OpsMcpEndpointConfig {
  allowedClients: string[];
  /** 端点鉴权令牌（settings KV `ops-mcp.token`，≥16 字符；仅服务端读取，禁止经命令返回） */
  token: string | null;
}

/** v7.63：对外 Ops MCP 端点配置（allowedClients + token；端点未配置 token 或客户端为空时按未启用处理） */
export function readOpsMcpEndpointConfig(db: ServiceDeps['db']): OpsMcpEndpointConfig {
  const raw = createSettingsRepository(db).getJson<unknown>('ops-mcp', {});
  const record =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as { token?: unknown })
      : {};
  const token =
    typeof record.token === 'string' && record.token.trim().length >= 16 ? record.token.trim() : null;
  return { allowedClients: readAllowedOpsMcpClients(db), token };
}
