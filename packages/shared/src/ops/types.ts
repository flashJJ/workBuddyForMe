/**
 * v7.56：WBFM Ops 控制面契约（shared 纯类型与目录元数据，不含任何 handler / IO）。
 *
 * 唯一事实源：命令目录（`OPS_COMMANDS`）同时驱动模型侧操作说明（wbfm_help/manual）、
 * UI 命令目录与后续 v7.57/v7.58 的预览/执行/MCP 适配；禁止第二份手写手册。
 */

export const OPS_CATEGORIES = [
  'project',
  'assistant',
  'knowledge',
  'capability',
  'work',
  'workspace',
  'diagnostics',
  'schedule',
  'document',
  'conversation',
  'flow',
  'pet',
  'stage',
  'memory',
  'self',
  'automation',
] as const;
export type OpsCategory = (typeof OPS_CATEGORIES)[number];

export const OPS_RISK_LEVELS = ['read', 'preview', 'write', 'destructive'] as const;
export type OpsRiskLevel = (typeof OPS_RISK_LEVELS)[number];

export const OPS_CONFIRM_MODES = ['none', 'preview', 'token'] as const;
export type OpsConfirmMode = (typeof OPS_CONFIRM_MODES)[number];

export const OPS_CARD_TYPES = ['list', 'describe', 'explain', 'preview', 'result'] as const;
export type OpsCardType = (typeof OPS_CARD_TYPES)[number];

export type OpsRequiredAbility = 'ops.read' | 'ops.preview' | 'ops.write';

/** 极简 JSON Schema 子集（参数校验与模型可读 schema 共用） */
export interface OpsJsonSchema {
  type: 'object' | 'string' | 'number' | 'boolean' | 'array';
  description?: string;
  properties?: Record<string, OpsJsonSchema>;
  required?: readonly string[];
  enum?: readonly string[];
  items?: OpsJsonSchema;
  additionalProperties?: boolean;
}

export interface OpsCommandMeta {
  id: string;
  aliases: readonly string[];
  category: OpsCategory;
  title: string;
  summary: string;
  /** 风险级别：read=只读；preview/write/destructive 预留给 v7.57+ */
  risk: OpsRiskLevel;
  /** 所需能力；v7.56 只读命令为 ops.read */
  requiredAbility: OpsRequiredAbility;
  confirm: OpsConfirmMode;
  card: OpsCardType;
  auditEvent: 'ops_command';
  paramsSchema: OpsJsonSchema;
}

/** 结构化结果信封：所有 Ops 命令/工具统一返回 ok/data/reason/nextActions/card */
export interface WbfmOpsResult<T = unknown> {
  ok: boolean;
  commandId: string;
  data?: T;
  reason?: string;
  nextActions?: string[];
  card?: OpsCardType;
}

export interface WbfmOpsHelpInput {
  category?: string;
  query?: string;
}

export interface WbfmOpsDescribeInput {
  commandId: string;
}

export interface WbfmOpsExplainInput {
  /** 指定只读命令 id 时经只读分发执行（等价 wbfm_explain 承载首批只读命令） */
  commandId?: string;
  args?: Record<string, unknown>;
  assistantId?: string;
  projectId?: string;
  conversationId?: string;
}

export interface WbfmOpsPreviewInput {
  commandId: string;
  args?: Record<string, unknown>;
  idempotencyKey?: string;
}

export interface WbfmOpsExecuteInput {
  commandId: string;
  args?: Record<string, unknown>;
  confirmToken?: string;
  idempotencyKey?: string;
}

export interface WbfmOpsToolBridge {
  help(input: WbfmOpsHelpInput): Promise<WbfmOpsResult> | WbfmOpsResult;
  describe(input: WbfmOpsDescribeInput): Promise<WbfmOpsResult> | WbfmOpsResult;
  explain(input: WbfmOpsExplainInput): Promise<WbfmOpsResult> | WbfmOpsResult;
  /** v7.57：写命令预览（dry-run/diff + 一次性确认令牌） */
  preview?(input: WbfmOpsPreviewInput): Promise<WbfmOpsResult> | WbfmOpsResult;
  /** v7.57：写命令执行（校验确认令牌/参数哈希/会话绑定/幂等键） */
  execute?(input: WbfmOpsExecuteInput): Promise<WbfmOpsResult> | WbfmOpsResult;
}

export interface WbfmOpsCommandSummary {
  id: string;
  aliases: readonly string[];
  category: OpsCategory;
  title: string;
  summary: string;
  risk: OpsRiskLevel;
  confirm: OpsConfirmMode;
  card: OpsCardType;
}

/** 有效配置解释（wbfm_explain / capability.explain）的结构化数据 */
export interface WbfmOpsExplainData {
  target: {
    conversationId: string | null;
    projectId: string | null;
    projectName: string | null;
    assistantId: string | null;
    assistantName: string | null;
    conversationKind: 'work' | 'pet' | 'ops';
  };
  effective: {
    memoryEnabled: boolean;
    projectContextEnabled: boolean;
    knowledgeBaseIds: string[];
    knowledgeBases: Array<{
      id: string;
      name: string;
      available: boolean;
      sources: string[];
      reasonCode: string;
      reason: string;
    }>;
    skills: Array<{
      id: string;
      available: boolean;
      sources: string[];
      reasonCode: string;
      reason: string;
    }>;
    tools: Array<{
      id: string;
      available: boolean;
      sources: string[];
      reasonCode: string;
      reason: string;
    }>;
    derivedTools: string[];
    model: {
      modelId: string | null;
      /** 解析后的模型记录 id（系统默认/兜底时与 modelId 不同） */
      resolvedModelId: string | null;
      source: 'conversation' | 'assistant' | 'system-default';
      resolved: boolean;
      reason?: string;
    };
  };
  blocked: Array<{
    kind: 'knowledge' | 'skill' | 'tool';
    id: string;
    reasonCode: string;
    reason: string;
  }>;
  nextActions: string[];
}
