import type { OpsCommandMeta } from './types';

const str = (description: string) => ({ type: 'string' as const, description });
const bool = (description: string) => ({ type: 'boolean' as const, description });
const num = (description: string) => ({ type: 'number' as const, description });
const enumStr = (values: readonly string[], description: string) => ({
  type: 'string' as const,
  enum: values,
  description,
});

/** v7.61：日常代办只读命令（文档/会话/MCP 工具/技能详情/工作流运行） */
const OPS_AUTOMATION_READ_LIST: OpsCommandMeta[] = [
  {
    id: 'document.list',
    aliases: ['kb-documents', 'docs'],
    category: 'document',
    title: '列出知识库文档',
    summary: '列出指定知识库下的文档（id、文件名、解析状态、分块数，可按文件名关键词过滤，最多 50 条）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        knowledgeBaseId: str('知识库 id'),
        q: str('文件名关键词（可选）'),
      },
      required: ['knowledgeBaseId'],
      additionalProperties: false,
    },
  },
  {
    id: 'conversation.list',
    aliases: ['conversations', 'chat-list'],
    category: 'conversation',
    title: '列出会话',
    summary: '按助手/类型（work/pet/ops）/项目/标题关键词列出会话（默认不含归档，最多 200 条）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        assistantId: str('助手 id（可选）'),
        kind: enumStr(['work', 'pet', 'ops'], '会话类型（可选）'),
        projectId: str('项目 id；传 none 仅看未分组（可选）'),
        q: str('标题关键词（可选）'),
        includeArchived: bool('是否包含已归档会话'),
        limit: num('返回条数 1–200'),
        offset: num('偏移量（分页）'),
      },
      additionalProperties: false,
    },
  },
  {
    id: 'conversation.search',
    aliases: ['chat-search'],
    category: 'conversation',
    title: '搜索会话标题',
    summary: '按标题关键词搜索会话（可按 work/pet/ops 过滤，最多 50 条，默认不含归档）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        query: str('标题关键词'),
        kind: enumStr(['work', 'pet', 'ops'], '会话类型（可选）'),
        includeArchived: bool('是否包含已归档会话'),
        limit: num('返回条数 1–50'),
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    id: 'mcp.tools',
    aliases: ['mcp-tools'],
    category: 'capability',
    title: '列出 MCP 服务器工具',
    summary: '列出已连接 MCP 服务器暴露的工具（限定名、描述摘要、权限等级；可按服务器 id 或名称过滤）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: { server: str('MCP 服务器 id 或名称（可选）') },
      additionalProperties: false,
    },
  },
  {
    id: 'skill.describe',
    aliases: ['skill-info'],
    category: 'capability',
    title: '查看技能详情',
    summary: '查看单个技能的启停状态、可用性、描述、版本、允许工具与提示模板数量（不含提示词全文）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'describe',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: { skill: str('技能 id 或名称') },
      required: ['skill'],
      additionalProperties: false,
    },
  },
  {
    id: 'flowrun.list',
    aliases: ['flow-runs'],
    category: 'flow',
    title: '列出工作流运行',
    summary: '列出最近的工作流运行记录（状态、触发方式、起止时间，可按工作流与状态过滤，最多 50 条）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        workflowId: str('工作流 id（可选）'),
        status: str('运行状态（可选，如 running/succeeded/failed）'),
        limit: num('返回条数 1–50'),
      },
      additionalProperties: false,
    },
  },
];

export const OPS_AUTOMATION_READ_COMMANDS: readonly OpsCommandMeta[] = Object.freeze(
  OPS_AUTOMATION_READ_LIST,
);
