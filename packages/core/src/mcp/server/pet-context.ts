/**
 * v5.7 Pet MCP 上下文：把 7 个工具接到桌面控制通道。
 *
 * 运行动态错误（桌宠未开 / 通道不可用）转成 MCP isError 文本，避免客户端只看到
 * 传输层 -32603；参数错误仍抛 McpInvalidParamsError。
 */
import { ChannelUnavailableError } from '../../computer/channel-client';
import type { PetChannelClient } from '../../pet/channel-client';
import type { McpCallResult, McpServerContext } from './mcp-server-core';
import { PET_MCP_TOOLS, createPetToolHandlers } from './pet-tools';

export const PET_MCP_SERVER_INFO = { name: 'wbfm-pet', version: '5.7.0' } as const;

export interface PetMcpContextDeps {
  client: PetChannelClient;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '桌宠控制失败';
}

export function createPetMcpContext({ client }: PetMcpContextDeps): McpServerContext {
  const handlers = createPetToolHandlers(client);
  return {
    serverInfo: { ...PET_MCP_SERVER_INFO },
    async listTools() {
      return PET_MCP_TOOLS;
    },
    async callTool(name, args): Promise<McpCallResult | null> {
      const handler = handlers.get(name as never);
      if (!handler) return null;
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof ChannelUnavailableError) {
          return { isError: true, content: [{ type: 'text', text: messageOf(error) }] };
        }
        throw error;
      }
    },
  };
}
