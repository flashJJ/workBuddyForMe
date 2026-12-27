/**
 * v7.53：能力作用域与有效能力视图唯一纯解析入口（shared：core 运行时与 Web 展示共用）。
 *
 * 规则（执行型能力最小授权，上下文型保持 v7.52 并集）：
 * - 技能：全局启用 ∩ 助手三态（inherit/selected/none） ∩ 项目收紧；
 * - 工具/MCP：全局可用（内置/流程/已连接 MCP） ∩ 助手三态（空数组兼容 none=纯对话） ∩ 项目收紧 ∩ 策略；
 * - 知识库：由 v7.52 EffectiveChatContext 解析结果传入（全局默认 ∪ 助手 ∪ 项目，去重过滤缺失）；
 * - `knowledge_search` 统一派生：工具作用域非 none 且有效知识库非空即可用；纯对话不派生并给出原因，
 *   显式开启但无有效知识库被拦 `knowledge_empty`；
 * - 每个候选能力输出 sources + available + reasonCode/reason，fingerprintMaterial 供能力指纹消费。
 */
export const CAPABILITY_SCOPE_MODES = ['inherit', 'selected', 'none'] as const;
export type CapabilityScopeMode = (typeof CAPABILITY_SCOPE_MODES)[number];

/** 与 @wbfm/shared/chat-context 的 KnowledgeScopeMode 结构等价（避免纯模块引入 barrel 类型环） */
export type EffectiveKnowledgeScopeMode = CapabilityScopeMode;
/** 与 KnowledgeBaseSource 结构等价（global > assistant > project 来源子集） */
export type EffectiveKnowledgeSource = 'global' | 'assistant' | 'project';

export type EffectiveCapabilityKind = 'skill' | 'tool' | 'knowledge_base';

export type CapabilitySource =
  | 'global'
  | 'assistant'
  | 'project'
  | 'skill'
  | 'derived'
  | 'session';

export const CAPABILITY_REASON_CODES = [
  'available',
  'global_not_enabled',
  'assistant_not_selected',
  'assistant_disabled',
  'project_excluded',
  'mcp_disconnected',
  'tool_unresolvable',
  'model_no_tools',
  'policy_limited',
  'knowledge_empty',
] as const;
export type CapabilityReasonCode = (typeof CAPABILITY_REASON_CODES)[number];

export const CAPABILITY_REASON_TEXT: Record<CapabilityReasonCode, string> = {
  available: '可用',
  global_not_enabled: '全局未启用',
  assistant_not_selected: '助手未选',
  assistant_disabled: '助手已关闭',
  project_excluded: '项目排除',
  mcp_disconnected: 'MCP 服务器断开',
  tool_unresolvable: '工具不可解析',
  model_no_tools: '模型不支持工具',
  policy_limited: '策略或审批拦截',
  knowledge_empty: '无有效知识库',
};

export function describeCapabilityReason(code: CapabilityReasonCode): string {
  return CAPABILITY_REASON_TEXT[code] ?? CAPABILITY_REASON_TEXT.tool_unresolvable;
}

/** 助手能力类三态显式覆盖（settings KV assistantCapabilityScopes[assistantId]） */
export interface AssistantCapabilityScopeOverrides {
  knowledge?: CapabilityScopeMode;
  skills?: CapabilityScopeMode;
  tools?: CapabilityScopeMode;
}

/** 项目能力收紧规则：只缩小不扩权；缺省/空数组=不收紧 */
export interface ProjectCapabilityScopeRule {
  allowedTools?: readonly string[];
  allowedSkills?: readonly string[];
}

/** 全局默认能力集合（settings KV；仅 inherit 作用域使用） */
export interface GlobalCapabilityDefaults {
  knowledgeBaseIds?: readonly string[];
  skillNames?: readonly string[];
  toolNames?: readonly string[];
  mcpServerNames?: readonly string[];
}

/** 全局工具可用性候选（内置/流程/已连接 MCP 工具；不可用项用于解释原因） */
export interface CapabilityToolCandidate {
  name: string;
  available: boolean;
  reasonCode?: CapabilityReasonCode;
  /** 所属 MCP 服务器名（mcp:<server>:<tool> 工具用于默认 MCP 展开） */
  mcpServer?: string;
}

/** MCP 服务器连接状态（用于断开/停用/默认展开解释） */
export interface CapabilityMcpServerStatus {
  available: boolean;
  reasonCode?: CapabilityReasonCode;
  /** 已连接服务器已发现的工具限定名 */
  tools?: readonly string[];
}

export interface EffectiveCapabilityInput {
  assistant: {
    enabledTools?: readonly string[] | null;
    skillNames?: readonly string[] | null;
    knowledgeBaseIds?: readonly string[] | null;
  } | null;
  assistantScopes?: AssistantCapabilityScopeOverrides | null;
  globalDefaults?: GlobalCapabilityDefaults | null;
  /** 全局已启用技能名（技能服务状态；顺序稳定） */
  enabledSkillNames?: readonly string[] | null;
  /** 全局已知技能名（含未启用；保留用于解释与后续面板） */
  knownSkillNames?: readonly string[] | null;
  /** 技能名 → 预绑定工具（仅有效技能使用） */
  skillTools?: Readonly<Record<string, readonly string[]>> | null;
  /** 全局工具清单（含不可用候选）；未提供时按“列出即可用”处理（展示兜底） */
  toolCandidates?: readonly CapabilityToolCandidate[] | null;
  mcpServerStatus?: Readonly<Record<string, CapabilityMcpServerStatus>> | null;
  projectScope?: ProjectCapabilityScopeRule | null;
  /** v7.52 有效知识库（含来源）；知识工具派生与展示用 */
  effectiveKnowledgeBaseIds?: readonly string[] | null;
  knowledgeBaseSources?: Readonly<Record<string, EffectiveKnowledgeSource>> | null;
  assistantKnowledgeScope?: EffectiveKnowledgeScopeMode | null;
  session?: 'chat' | 'task' | 'meeting' | 'collab' | 'pet' | null;
  supportsTools?: boolean | null;
  policyLimitedTools?: readonly string[] | null;
}

export interface EffectiveCapabilityItem {
  kind: EffectiveCapabilityKind;
  id: string;
  available: boolean;
  sources: CapabilitySource[];
  reasonCode: CapabilityReasonCode;
  reason: string;
}

export interface CapabilityClassView<M extends string = CapabilityScopeMode> {
  mode: M;
  available: string[];
  items: EffectiveCapabilityItem[];
}

export interface EffectiveCapabilityView {
  skills: CapabilityClassView;
  tools: CapabilityClassView & { derived: string[] };
  knowledgeBases: CapabilityClassView<EffectiveKnowledgeScopeMode>;
  /** 能力指纹材料：脱敏、稳定、不含提示词/消息/密钥 */
  fingerprintMaterial: {
    skillScope: CapabilityScopeMode;
    toolScope: CapabilityScopeMode;
    knowledgeScope: EffectiveKnowledgeScopeMode;
    effectiveSkills: string[];
    effectiveTools: string[];
    effectiveKnowledgeBases: string[];
    derivedTools: string[];
    blockedTools: Array<{ name: string; reasonCode: CapabilityReasonCode }>;
  };
}

/** 归一化字符串列表：trim、去空、去重、保序（不做数量截断） */
export function normalizeCapabilityNames(values: readonly unknown[] | null | undefined): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** 三态归一化：显式模式优先；非空列表 → selected；空列表 → emptyMode */
export function resolveCapabilityScopeMode(
  values: readonly string[] | null | undefined,
  explicit?: CapabilityScopeMode | null,
  emptyMode: CapabilityScopeMode = 'none',
): CapabilityScopeMode {
  if (explicit) return explicit;
  const names = normalizeCapabilityNames(values ?? []);
  return names.length > 0 ? 'selected' : emptyMode;
}

export type EffectiveSkillScopeInput = Pick<
  EffectiveCapabilityInput,
  'assistant' | 'assistantScopes' | 'globalDefaults' | 'enabledSkillNames' | 'knownSkillNames' | 'projectScope'
>;

/** 有效技能视图（技能装配与完整能力视图共用同一规则） */
export function resolveEffectiveSkillScope(input: EffectiveSkillScopeInput): CapabilityClassView {
  const assistantSkills = normalizeCapabilityNames(input.assistant?.skillNames ?? []);
  const mode = resolveCapabilityScopeMode(assistantSkills, input.assistantScopes?.skills, 'inherit');
  const enabled = normalizeCapabilityNames(input.enabledSkillNames ?? []);
  const enabledSet = new Set(enabled);
  const globalDefault = normalizeCapabilityNames(input.globalDefaults?.skillNames ?? []);
  const defaultSkills = globalDefault.length > 0 ? globalDefault : enabled;
  const assistantSet = new Set(assistantSkills);
  const allowedProject = normalizeCapabilityNames(input.projectScope?.allowedSkills ?? []);
  const projectLimited = allowedProject.length > 0;

  const candidates = new Map<string, CapabilitySource[]>();
  const push = (name: string, source: CapabilitySource): void => {
    const list = candidates.get(name) ?? [];
    if (!list.includes(source)) list.push(source);
    candidates.set(name, list);
  };
  if (mode === 'none') {
    for (const name of assistantSkills) push(name, 'assistant');
    for (const name of globalDefault) push(name, 'global');
  } else if (mode === 'inherit') {
    for (const name of defaultSkills) push(name, 'global');
  } else {
    for (const name of assistantSkills) push(name, 'assistant');
    // 全局默认中未被助手选中的技能：明确标注“助手未选”而非静默消失
    for (const name of defaultSkills) if (!assistantSet.has(name)) push(name, 'global');
  }

  const items: EffectiveCapabilityItem[] = [];
  const available: string[] = [];
  for (const [name, sources] of candidates) {
    let reasonCode: CapabilityReasonCode = 'available';
    if (mode === 'none') reasonCode = 'assistant_disabled';
    else if (!enabledSet.has(name)) reasonCode = 'global_not_enabled';
    else if (mode === 'selected' && !assistantSet.has(name)) reasonCode = 'assistant_not_selected';
    else if (projectLimited && !allowedProject.includes(name)) reasonCode = 'project_excluded';
    const ok = reasonCode === 'available';
    if (ok) available.push(name);
    items.push({
      kind: 'skill',
      id: name,
      available: ok,
      sources,
      reasonCode,
      reason: describeCapabilityReason(reasonCode),
    });
  }
  return { mode, available, items };
}
