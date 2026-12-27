import type { OpsCommandMeta } from '../types';

const str = (description: string) => ({ type: 'string' as const, description });

/** v7.63：自动化与治理只读命令（短语触发器/事件剧本/工作流详情/Ops MCP 端点状态） */
const OPS_CONTROL_READ_LIST: OpsCommandMeta[] = [
  {
    id: 'trigger.list',
    aliases: ['event-triggers'],
    category: 'automation',
    title: '列出短语触发器',
    summary: '列出已配置的事件短语触发器（助手、绑定剧本、短语、冷却/时段/每日上限与启用状态；可按助手过滤，最多 100 条）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: { assistantId: str('助手 id（可选）') },
      additionalProperties: false,
    },
  },
  {
    id: 'script.list',
    aliases: ['event-scripts', 'script-list'],
    category: 'automation',
    title: '列出能力包事件剧本',
    summary: '列出已安装的能力包事件剧本（id、名称、来源包、启用状态与触发短语摘要，最多 100 条）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    id: 'flow.describe',
    aliases: ['describe-flow'],
    category: 'flow',
    title: '查看工作流详情',
    summary: '查看单个工作流的版本/发布状态、当前图节点数与边数、最近版本与最近 5 次运行摘要。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'describe',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: { workflowId: str('工作流 id') },
      required: ['workflowId'],
      additionalProperties: false,
    },
  },
  {
    id: 'opsmcp.status',
    aliases: ['ops-mcp-status'],
    category: 'automation',
    title: '查看 Ops MCP 端点状态',
    summary: '查看对外 Ops MCP 端点路径、授权客户端列表、端点令牌是否已配置与工具数量（永不返回令牌正文）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'describe',
    auditEvent: 'ops_command',
    paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

export const OPS_CONTROL_READ_COMMANDS: readonly OpsCommandMeta[] = Object.freeze(
  OPS_CONTROL_READ_LIST,
);
