/** MCP 默认客户端工厂与最小 OAuth 能力（从 mcp/registry.ts 外提，守 260 行预警） */
import type { McpServerConfig } from '@wbfm/shared/types';
import { createMcpClient, type McpClient } from '../client';
import { createMcpHttpClient } from '../http-transport';
import { spawnStdioTransport } from '../stdio-transport';

/** 注册表只依赖最小 OAuth 能力，避免与具体服务实现耦合 */
export interface McpOAuthProvider {
  authorizationHeaders(serverId: string): Promise<Record<string, string>>;
  refresh(serverId: string): Promise<Record<string, string> | null>;
  clear(serverId: string): void;
}

export function defaultClientFactory(
  config: McpServerConfig,
  hooks: {
    onToolsChanged: () => void;
    onClose: (detail: { code: number | null; signal: NodeJS.Signals | null }) => void;
  },
  oauth?: McpOAuthProvider,
): McpClient {
  if (config.transport === 'http') {
    return createMcpHttpClient({
      url: config.url,
      headers: config.headers,
      auth: oauth
        ? {
            headers: () => oauth.authorizationHeaders(config.id),
            refresh: () => oauth.refresh(config.id),
          }
        : undefined,
    });
  }
  const transport = spawnStdioTransport({
    command: config.command,
    args: config.args,
    env: config.env,
    onClose: hooks.onClose,
  });
  const client = createMcpClient({ transport, onToolsChanged: hooks.onToolsChanged });
  transport.setMessageHandler((message) => client.handleMessage(message));
  return client;
}
