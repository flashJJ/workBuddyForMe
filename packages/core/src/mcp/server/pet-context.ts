/**
 * v5.7 Pet MCP 上下文：把 7 个工具接到桌面控制通道。
 *
 * 运行动态错误（桌宠未开 / 通道不可用）转成 MCP isError 文本，避免客户端只看到
 * 传输层 -32603；参数错误仍抛 McpInvalidParamsError。
 */
import type { PetCapabilityManifest } from '@wbfm/shared/schemas';
import { ChannelUnavailableError } from '../../computer/channel-client';
import type { PetChannelClient } from '../../pet/channel-client';
import type { PetProgramStore } from '../../pet/program-service';
import type { McpCallResult, McpServerContext } from './mcp-server-core';
import { PET_MCP_TOOLS, createPetToolHandlers } from './pet-tools';
import type { PetApproachTargetRefResolver } from './pet-approach-refs';

export const PET_MCP_SERVER_INFO = { name: 'wbfm-pet', version: '6.3.0' } as const;

export interface PetMcpContextDeps {
  client: PetChannelClient;
  /** v6.3 M3：能力清单真源（web 注入；支持当前 rig 异步投影） */
  capabilities?: () => PetCapabilityManifest | Promise<PetCapabilityManifest>;
  /** v6.3 M3b：她的小节目（缺省时 programId 复用不可用） */
  programs?: PetProgramStore;
  /** v7.9 Task 5 D1-A：受信任观察签发的一次性 targetRef 解析；缺省时 pet_approach 拒绝 */
  approachTargetRefs?: PetApproachTargetRefResolver | null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '桌宠控制失败';
}

export function createPetMcpContext({
  client,
  capabilities,
  programs,
  approachTargetRefs,
}: PetMcpContextDeps): McpServerContext {
  const handlers = createPetToolHandlers(client, capabilities, programs, approachTargetRefs);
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
