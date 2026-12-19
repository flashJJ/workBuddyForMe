import { MCP_CALL_TIMEOUT_MS } from '@wbfm/shared/constants';
import type { McpToolInfo } from '@wbfm/shared/types';
import type { Tool, ToolContext, ToolResult } from '../tools/types';
import type { McpRegistry } from './registry';

/** MCP 工具描述统一追加来源标注（v0.6 P0-4 可观测性也用这个前缀） */
function describeSource(info: McpToolInfo): string {
  return `（来源：MCP 服务器 ${info.serverName}）`;
}

/**
 * 把 MCP 工具包装为与内置工具同构的 Tool：
 * - 参数 schema 直接透传服务端 inputSchema（JSON Schema）；
 * - 结果仅回传文本聚合；isError 归一为 ok:false；
 * - 超时用 MCP_CALL_TIMEOUT_MS（文件检索类操作较慢）。
 */
export function createMcpTool(info: McpToolInfo, registry: McpRegistry): Tool {
  const permission = info.permission ?? 'write';
  const sideEffecting = permission !== 'read';
  return {
    name: info.qualifiedName,
    description: `${info.description || 'MCP 工具'}${describeSource(info)}`,
    // 服务器未声明 annotations 时按 write 处理：read 会跳过 HITL 与 plan_only 限制
    permission,
    parameters: info.inputSchema,
    // v7.10 Task 5：工具级超时与 MCP 调用超时对齐，避免外层提前 abort 造成误分类
    timeoutMs: MCP_CALL_TIMEOUT_MS,
    async run(rawArgs: unknown, ctx: ToolContext): Promise<ToolResult> {
      if (ctx.signal?.aborted) {
        return {
          ok: false,
          output: `MCP 工具调用已取消：收到停止信号，未发送请求（${info.qualifiedName}）。`,
          summary: '已取消（请求未发送）',
        };
      }
      const outcome = await registry.callTool(
        info.qualifiedName,
        rawArgs,
        MCP_CALL_TIMEOUT_MS,
        { ...(ctx.signal ? { signal: ctx.signal } : {}), sideEffecting },
      );
      if (!outcome) {
        return {
          ok: false,
          output: `MCP 工具 ${info.qualifiedName} 所在服务器未连接或工具已下线。`,
          summary: 'MCP 服务器未连接',
        };
      }
      if (outcome.outcomeUnknown || outcome.status === 'outcome_unknown') {
        return {
          ok: false,
          output: outcome.output,
          summary: '结果未知（可能已执行）',
          outcomeUnknown: true,
        };
      }
      if (outcome.status === 'cancelled') {
        return {
          ok: false,
          output: outcome.output,
          summary: '已取消',
        };
      }
      return {
        ok: outcome.ok,
        output: outcome.output,
        summary: outcome.output,
      };
    },
  };
}
