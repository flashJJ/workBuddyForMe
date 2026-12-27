import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { Tool, ToolResult } from '../tools/types';
import { WBFM_OPS_TOOL_NAMES } from './names';

/**
 * v7.56：WBFM Ops 稳定工具面（wbfm_help / wbfm_describe / wbfm_explain）。
 * 不注册进 ALL_TOOLS（助手白名单不可勾选、普通会话不可见）；
 * 仅在桌宠指挥模式会话（kind=ops）由能力视图隐式注入，并经 ToolContext.ops 桥执行。
 */

function readArgs(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function toToolResult(result: WbfmOpsResult): ToolResult {
  return {
    ok: result.ok,
    output: JSON.stringify(result),
    summary: result.ok
      ? `WBFM Ops：${result.commandId}`
      : `WBFM Ops 失败：${result.reason ?? 'error'}`,
  };
}

function missingBridge(): ToolResult {
  return {
    ok: false,
    summary: 'WBFM Ops 未授权',
    output: JSON.stringify({
      ok: false,
      commandId: 'wbfm_ops',
      reason: 'ops_unavailable',
      nextActions: ['仅在显式授权的桌宠指挥模式会话（kind=ops）可调用 WBFM Ops 只读工具'],
    }),
  };
}

export const wbfmHelpTool: Tool = {
  name: 'wbfm_help',
  description:
    '查询 WBFM Ops 只读命令目录（可按 category 或关键词 query 过滤）。返回命令 id、别名、风险级别与摘要；不修改任何配置。',
  parameters: {
    type: 'object',
    properties: {
      category: { type: 'string', description: '命令类别（project/assistant/knowledge/capability/work/workspace/diagnostics）' },
      query: { type: 'string', description: '按关键词过滤命令' },
    },
    additionalProperties: false,
  },
  permission: 'read',
  async run(rawArgs, ctx) {
    if (!ctx.ops) return missingBridge();
    const args = readArgs(rawArgs);
    return toToolResult(
      await ctx.ops.help({
        ...(typeof args.category === 'string' ? { category: args.category } : {}),
        ...(typeof args.query === 'string' ? { query: args.query } : {}),
      }),
    );
  },
};

export const wbfmDescribeTool: Tool = {
  name: 'wbfm_describe',
  description:
    '查看单个 WBFM Ops 命令的完整定义（参数 schema、风险级别、确认规则、返回卡片与调用方式）。只读。',
  parameters: {
    type: 'object',
    properties: {
      commandId: { type: 'string', description: '命令 id 或别名（先用 wbfm_help 查询）' },
    },
    required: ['commandId'],
    additionalProperties: false,
  },
  permission: 'read',
  async run(rawArgs, ctx) {
    if (!ctx.ops) return missingBridge();
    const args = readArgs(rawArgs);
    return toToolResult(
      await ctx.ops.describe({ commandId: typeof args.commandId === 'string' ? args.commandId : '' }),
    );
  },
};

export const wbfmExplainTool: Tool = {
  name: 'wbfm_explain',
  description:
    '解释 WBFM 有效配置（项目/助手/会话的有效知识库、技能、工具、模型与来源/被拦原因与下一步）；也可传 commandId + args 执行首批只读命令（如 project.list）。不修改任何配置。',
  parameters: {
    type: 'object',
    properties: {
      commandId: { type: 'string', description: '（可选）只读命令 id；缺省执行 capability.explain' },
      args: { type: 'object', description: '（可选）对应命令参数对象' },
      assistantId: { type: 'string', description: '（可选）目标助手 id' },
      projectId: { type: 'string', description: '（可选）目标项目 id' },
      conversationId: { type: 'string', description: '（可选）目标会话 id' },
    },
    additionalProperties: false,
  },
  permission: 'read',
  async run(rawArgs, ctx) {
    if (!ctx.ops) return missingBridge();
    const args = readArgs(rawArgs);
    return toToolResult(
      await ctx.ops.explain({
        ...(typeof args.commandId === 'string' ? { commandId: args.commandId } : {}),
        ...(args.args && typeof args.args === 'object' && !Array.isArray(args.args)
          ? { args: args.args as Record<string, unknown> }
          : {}),
        ...(typeof args.assistantId === 'string' ? { assistantId: args.assistantId } : {}),
        ...(typeof args.projectId === 'string' ? { projectId: args.projectId } : {}),
        ...(typeof args.conversationId === 'string' ? { conversationId: args.conversationId } : {}),
      }),
    );
  },
};

export const WBFM_OPS_TOOLS: Record<string, Tool> = {
  wbfm_help: wbfmHelpTool,
  wbfm_describe: wbfmDescribeTool,
  wbfm_explain: wbfmExplainTool,
};

export const WBFM_OPS_TOOL_LIST: readonly Tool[] = WBFM_OPS_TOOL_NAMES.map(
  (name) => WBFM_OPS_TOOLS[name]!,
);
