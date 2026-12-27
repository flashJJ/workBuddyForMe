import { OPS_WRITE_COMMANDS } from './write-catalog';
import { OPS_CONFIG_COMMANDS } from './config-catalog';
import { OPS_AUTOMATION_READ_COMMANDS } from './automation-read-catalog';
import { OPS_AUTOMATION_TASK_COMMANDS } from './automation-task-catalog';
import { OPS_AUTOMATION_CONFIG_COMMANDS } from './automation-config-catalog';
import { OPS_PET_READ_COMMANDS } from './pet/pet-read-catalog';
import { OPS_PET_WRITE_COMMANDS } from './pet/pet-write-catalog';
import { OPS_CONTROL_READ_COMMANDS } from './control/control-read-catalog';
import { OPS_CONTROL_WRITE_COMMANDS } from './control/control-write-catalog';
import type { OpsCommandMeta, OpsJsonSchema, WbfmOpsCommandSummary, WbfmOpsDescribeInput, WbfmOpsHelpInput } from './types';

const optionalString = (description: string): OpsJsonSchema => ({ type: 'string', description });

/** 首批只读命令（v7.56）：项目 / 助手 / 知识库 / 能力解释 / 任务 / 工作流 / 日程 / 工作目录 */
const OPS_COMMAND_LIST: OpsCommandMeta[] = [
  {
    id: 'project.list',
    aliases: ['projects'],
    category: 'project',
    title: '列出项目',
    summary: '列出 WBFM 中全部项目（名称、绑定知识库、默认助手、工作目录参考）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    id: 'project.describe',
    aliases: ['project.get'],
    category: 'project',
    title: '查看项目详情',
    summary: '查看单个项目的约定、默认助手、绑定知识库与工作目录参考。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'describe',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: { projectId: { type: 'string', description: '项目 id' } },
      required: ['projectId'],
      additionalProperties: false,
    },
  },
  {
    id: 'assistant.list',
    aliases: ['assistants'],
    category: 'assistant',
    title: '列出助手/角色',
    summary: '列出全部助手（模型绑定、知识库、技能、工具与记忆开关的配置摘要）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    id: 'assistant.describe',
    aliases: ['assistant.get'],
    category: 'assistant',
    title: '查看助手配置',
    summary: '查看单个助手的模型、备用链、知识库、技能与工具配置（不含提示词全文/密钥）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'describe',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: { assistantId: { type: 'string', description: '助手 id' } },
      required: ['assistantId'],
      additionalProperties: false,
    },
  },
  {
    id: 'knowledge.list',
    aliases: ['knowledge-bases'],
    category: 'knowledge',
    title: '列出知识库',
    summary: '列出全部知识库及其文档数量。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    id: 'knowledge.describe',
    aliases: ['knowledge.get'],
    category: 'knowledge',
    title: '查看知识库文档',
    summary: '查看单个知识库及其文档列表（最多 50 条）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'describe',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: { knowledgeBaseId: { type: 'string', description: '知识库 id' } },
      required: ['knowledgeBaseId'],
      additionalProperties: false,
    },
  },
  {
    id: 'task.list',
    aliases: ['tasks'],
    category: 'work',
    title: '列出任务运行',
    summary: '列出最近的桌面任务运行记录（状态、目标、步数）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    id: 'workflow.list',
    aliases: ['workflows'],
    category: 'work',
    title: '列出工作流',
    summary: '列出工作流及其当前/发布版本状态。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    id: 'schedule.list',
    aliases: ['schedules'],
    category: 'work',
    title: '列出日程/定时任务',
    summary: '列出已配置的定时助手任务（启用状态、下次触发时间）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'list',
    auditEvent: 'ops_command',
    paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    id: 'workspace.describe',
    aliases: ['workspace.explain'],
    category: 'workspace',
    title: '查看工作目录边界',
    summary: '说明项目工作目录配置与授权边界（仅作路径参考，不授予文件访问权限）。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'explain',
    auditEvent: 'ops_command',
    paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    id: 'capability.explain',
    aliases: ['explain', 'why-not-working'],
    category: 'diagnostics',
    title: '解释有效配置与不可用原因',
    summary:
      '按会话/项目/助手解释有效知识库、技能、工具与模型来源，并列出被拦原因与可执行下一步。',
    risk: 'read',
    requiredAbility: 'ops.read',
    confirm: 'none',
    card: 'explain',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        conversationId: optionalString('会话 id（可选，默认按项目/助手解释）'),
        projectId: optionalString('项目 id（可选）'),
        assistantId: optionalString('助手 id（可选）'),
      },
      additionalProperties: false,
    },
  },
  ...OPS_WRITE_COMMANDS,
  ...OPS_CONFIG_COMMANDS,
  ...OPS_AUTOMATION_READ_COMMANDS,
  ...OPS_AUTOMATION_TASK_COMMANDS,
  ...OPS_AUTOMATION_CONFIG_COMMANDS,
  ...OPS_PET_READ_COMMANDS,
  ...OPS_PET_WRITE_COMMANDS,
  ...OPS_CONTROL_READ_COMMANDS,
  ...OPS_CONTROL_WRITE_COMMANDS,
];

export const OPS_COMMANDS: readonly OpsCommandMeta[] = Object.freeze(OPS_COMMAND_LIST);

const byId = new Map<string, OpsCommandMeta>();
const byAlias = new Map<string, OpsCommandMeta>();
for (const command of OPS_COMMANDS) {
  byId.set(command.id, command);
  for (const alias of command.aliases) byAlias.set(alias, command);
}

export function findOpsCommand(idOrAlias: string): OpsCommandMeta | null {
  const key = idOrAlias.trim();
  if (!key) return null;
  return byId.get(key) ?? byAlias.get(key) ?? null;
}

export function summarizeOpsCommand(command: OpsCommandMeta): WbfmOpsCommandSummary {
  return {
    id: command.id,
    aliases: command.aliases,
    category: command.category,
    title: command.title,
    summary: command.summary,
    risk: command.risk,
    confirm: command.confirm,
    card: command.card,
  };
}

export function listOpsCommands(input: WbfmOpsHelpInput = {}): OpsCommandMeta[] {
  const category = input.category?.trim().toLowerCase();
  const query = input.query?.trim().toLowerCase();
  return OPS_COMMANDS.filter((command) => {
    if (category && command.category !== category) return false;
    if (!query) return true;
    const haystack = [
      command.id,
      ...command.aliases,
      command.title,
      command.summary,
      command.category,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}

export function describeOpsCommand(input: WbfmOpsDescribeInput): OpsCommandMeta | null {
  return findOpsCommand(input.commandId);
}

/** 注册表生成模型可读操作说明（唯一来源；UI 目录与 wbfm_help 共用同一份元数据） */
export function buildOpsManual(): string {
  const lines = ['# WBFM Ops 命令目录（由注册表生成，禁止手写副本）', ''];
  for (const category of [...new Set(OPS_COMMANDS.map((command) => command.category))]) {
    lines.push(`## ${category}`);
    for (const command of OPS_COMMANDS.filter((item) => item.category === category)) {
      const aliases = command.aliases.length > 0 ? `（别名：${command.aliases.join('、')}）` : '';
      lines.push(
        `- ${command.id}${aliases}：${command.title} —— ${command.summary} [risk=${command.risk}, confirm=${command.confirm}, card=${command.card}]`,
      );
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

/** 桌宠指挥模式系统指引（由注册表生成；只读/写入确认边界显式声明） */
export function buildOpsModePrompt(): string {
  return [
    '【WBFM 指挥模式】',
    '只用 wbfm_help/wbfm_describe 查命令与参数，wbfm_explain 读配置/解释原因或执行只读命令；写操作必须 wbfm_preview → 用户确认 → wbfm_execute（无令牌禁止写入）。',
    '回答用中文，先结论后依据（来源/被拦原因）再给下一步；不输出密钥与敏感正文。',
    '',
    buildOpsManual(),
  ].join('\n');
}
