import type { OpsCommandMeta } from '../types';

const str = (description: string) => ({ type: 'string' as const, description });
const bool = (description: string) => ({ type: 'boolean' as const, description });
const num = (description: string) => ({ type: 'number' as const, description });
const strArr = (description: string) => ({
  type: 'array' as const,
  items: { type: 'string' as const },
  description,
});
const enumStr = (values: readonly string[], description: string) => ({
  type: 'string' as const,
  enum: values,
  description,
});

/** v7.63：自动化与治理写命令（触发器/事件剧本启停 + 两个复合场景） */
const OPS_CONTROL_WRITE_LIST: OpsCommandMeta[] = [
  {
    id: 'trigger.set-enabled',
    aliases: ['toggle-trigger'],
    category: 'automation',
    title: '启用或停用短语触发器',
    summary: '启用或停用已配置的事件短语触发器，预览与结果返回前后状态。写入需先预览并确认。',
    risk: 'write',
    requiredAbility: 'ops.write',
    confirm: 'token',
    card: 'result',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        triggerId: str('短语触发器 id'),
        enabled: bool('true=启用，false=停用'),
        idempotencyKey: str('幂等键'),
      },
      required: ['triggerId', 'enabled'],
      additionalProperties: false,
    },
  },
  {
    id: 'script.set-enabled',
    aliases: ['toggle-event-script'],
    category: 'automation',
    title: '启用或停用事件剧本',
    summary: '启用或停用已安装的能力包事件剧本（不修改定义内容）。写入需先预览并确认。',
    risk: 'write',
    requiredAbility: 'ops.write',
    confirm: 'token',
    card: 'result',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        scriptId: str('能力包事件剧本 id'),
        enabled: bool('true=启用，false=停用'),
        idempotencyKey: str('幂等键'),
      },
      required: ['scriptId', 'enabled'],
      additionalProperties: false,
    },
  },
  {
    id: 'recipe.assistant-setup',
    aliases: ['assistant-setup'],
    category: 'assistant',
    title: '复合场景：一步完成助手创建或调参',
    summary: '按是否提供 assistantId 自动选择 assistant.create 或 assistant.update，并应用模型/知识库/技能/工具/记忆/采样参数；预览展示展开步骤。写入需先预览并确认。',
    risk: 'write',
    requiredAbility: 'ops.write',
    confirm: 'token',
    card: 'result',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        assistantId: str('助手 id（提供则走更新，否则按 name 新建）'),
        name: str('助手名称（新建必填）'),
        emoji: str('助手 emoji（可选）'),
        color: str('主题色 #RRGGBB（可选）'),
        modelId: str('对话模型 id（可选）'),
        knowledgeBaseIds: strArr('绑定知识库 id 列表（可选）'),
        enabledTools: strArr('启用工具名列表（可选）'),
        skillNames: strArr('技能名列表（可选）'),
        memoryEnabled: bool('是否开启长期记忆（可选）'),
        temperature: num('采样温度 0–2（可选）'),
        topP: num('核采样 topP 0–1（可选）'),
        maxTokens: num('最大输出 token（可选）'),
        idempotencyKey: str('幂等键'),
      },
      additionalProperties: false,
    },
  },
  {
    id: 'recipe.reminder',
    aliases: ['reminder-recipe'],
    category: 'schedule',
    title: '复合场景：为助手设置提醒',
    summary: '一步为助手创建角色化提醒（校验助手存在与时间不过期），内部展开为 schedule.create 原子步骤。写入需先预览并确认。',
    risk: 'write',
    requiredAbility: 'ops.write',
    confirm: 'token',
    card: 'result',
    auditEvent: 'ops_command',
    paramsSchema: {
      type: 'object',
      properties: {
        assistantId: str('助手 id'),
        kind: enumStr(['once', 'daily', 'weekly'], '提醒类型'),
        hour: num('本地小时 0–23'),
        minute: num('本地分钟 0–59'),
        weekday: num('每周提醒的星期 0–6（weekly 必填）'),
        atDate: str('单次提醒日期 YYYY-MM-DD（once 必填）'),
        timezone: str('时区（默认 Asia/Shanghai）'),
        text: str('提醒内容（1–200 字符）'),
        idempotencyKey: str('幂等键'),
      },
      required: ['assistantId', 'kind', 'hour', 'minute', 'text'],
      additionalProperties: false,
    },
  },
];

export const OPS_CONTROL_WRITE_COMMANDS: readonly OpsCommandMeta[] = Object.freeze(
  OPS_CONTROL_WRITE_LIST,
);
