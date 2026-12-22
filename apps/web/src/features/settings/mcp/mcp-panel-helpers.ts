/** MCP 面板状态文案与展示辅助（批次 17 从 mcp-panel.tsx 外提，守 260 行预警） */
import type { McpOAuthStatus, McpServerInfo } from '@wbfm/shared/types';
import type { McpServerStatus } from '@wbfm/shared/constants';
import type { MessageKey } from '@wbfm/shared/i18n';

export const STATUS_KEYS: Record<McpServerStatus, MessageKey> = {
  connected: 'settingsMcp.mcp.status.connected',
  connecting: 'settingsMcp.mcp.status.connecting',
  disconnected: 'settingsMcp.mcp.status.disconnected',
  error: 'settingsMcp.mcp.status.error',
};

export const STATUS_STYLES: Record<McpServerStatus, string> = {
  connected: 'border-success/30 bg-success-background text-success',
  connecting: 'border-warning/30 bg-warning-background text-warning',
  disconnected: 'border-muted bg-muted text-muted-foreground',
  error: 'border-destructive/30 bg-destructive/10 text-destructive',
};

export function commandSummary(server: McpServerInfo): string {
  if (server.transport === 'http') return server.url || '—';
  const parts = [server.command, ...(server.args ?? [])].filter(Boolean);
  return parts.join(' ');
}

/** 自带 Authorization（PAT）的服务器不需要也不应展示 OAuth 授权入口 */
export function hasStaticAuthHeader(server: McpServerInfo): boolean {
  return Object.keys(server.headers ?? {}).some((key) => key.toLowerCase() === 'authorization');
}

/** 只有已授权或明确因 401 失败的服务器才展示 OAuth 行，避免对普通远程服务器造成误解 */
export function needsOAuth(server: McpServerInfo, status: McpOAuthStatus | undefined): boolean {
  if (status?.authorized) return true;
  return server.status === 'error' && /鉴权|401|oauth/i.test(server.statusDetail ?? '');
}
