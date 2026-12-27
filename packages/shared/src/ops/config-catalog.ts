import type { OpsCommandMeta } from './types';

const strArr = (description: string) => ({ type: 'array' as const, items: { type: 'string' as const }, description });
const str = (description: string) => ({ type: 'string' as const, description });

/** v7.58：配置类命令 + 复合场景 + 审计查询（同一注册表；写入走 token 确认协议） */
const OPS_CONFIG_LIST: OpsCommandMeta[] = [
  {
    id: 'config.set-global-defaults',
    aliases: ['global-defaults'],
    category: 'capability',
    title: '设置全局默认能力',
    summary: '设置全局默认知识库/技能/工具/MCP 服务器集合，预览与结果返回对默认助手生效能力的前后差异。',
    risk: 'write',
    requiredAbility: 'ops.write',
    confirm: 'token',
    card: 'result',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        knowledgeBaseIds: strArr('全局默认知识库 id 列表'),
        skillNames: strArr('全局默认技能名列表'),
        toolNames: strArr('全局默认工具名列表'),
        mcpServerNames: strArr('全局默认 MCP 服务器名列表'),
        idempotencyKey: str('幂等键'),
      },
      additionalProperties: false,
    },
  },
  {
    id: 'recipe.project-setup',
    aliases: ['project-setup'],
    category: 'project',
    title: '复合场景：新建项目并完成绑定',
    summary: '一步创建项目并绑定知识库/默认助手（内部展开为 project.create → project.update 原子步骤，逐步可审计）。',
    risk: 'write',
    requiredAbility: 'ops.write',
    confirm: 'token',
    card: 'result',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '项目名称' },
        instructions: str('项目约定（仅背景数据）'),
        knowledgeBaseIds: strArr('绑定知识库 id 列表'),
        defaultAssistantId: str('默认助手 id'),
        idempotencyKey: str('幂等键'),
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    id: 'audit.list',
    aliases: ['audit-log'],
    category: 'diagnostics',
    title: '查看最近指挥命令审计',
    summary: '查看最近的 WBFM Ops 审计事件（命令 id、来源、结果状态；不返回参数正文）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: { limit: { type: 'number', description: '返回条数（1-50）' } },
      additionalProperties: false,
    },
  },
];

export const OPS_CONFIG_COMMANDS: readonly OpsCommandMeta[] = Object.freeze(OPS_CONFIG_LIST);
