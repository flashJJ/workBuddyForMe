import type {
  AssistantCapabilityScopeOverrides,
  CapabilityMcpServerStatus,
  CapabilityReasonCode,
  CapabilityToolCandidate,
  EffectiveCapabilityView,
  GlobalCapabilityDefaults,
  ProjectCapabilityScopeRule,
} from '@wbfm/shared/capability-scope';
import type { KnowledgeBaseSource, KnowledgeScopeMode } from '@wbfm/shared/chat-context';

/**
 * v7.36-22 会话能力视图（纯契约模块）：助手能力配置 × 会话类型 × 会话附加能力
 * → 允许工具集 + 来源说明 + 稳定来源指纹。
 *
 * 不变量：形象 / 声线 / 桌宠外观 / 语气 / 角色卡 / 提示词等展示层字段不进入输入与计算；
 * 同一助手只切换展示层前后，allowedTools 与 sourceFingerprint 完全一致。
 * 本模块不依赖 DB / 运行时服务 / React，只输出「允许发现的工具集」；
 * 策略 deny、permissionMode、HITL 审批与桌面票据仍由门控链路独立实时执行。
 */

export const CAPABILITY_SESSION_TYPES = ['chat', 'task', 'meeting', 'collab'] as const;
export type CapabilitySession = (typeof CAPABILITY_SESSION_TYPES)[number];

/** 工具来源：助手显式白名单 / 运行时隐式注入 / 会话类型附加 / 全局默认 / 知识派生 / 技能包 */
export type CapabilityToolOrigin =
  | 'assistant'
  | 'implicit'
  | 'session'
  | 'global'
  | 'derived'
  | 'skill';

export interface CapabilityToolEntry {
  name: string;
  origin: CapabilityToolOrigin;
  /** 稳定来源说明（不含提示词/参数/密钥） */
  reason: string;
}

/** v7.53：被拦工具（原因码 + 可读原因，替代静默过滤） */
export interface BlockedCapabilityTool {
  name: string;
  reasonCode: CapabilityReasonCode;
  reason: string;
}

/** 助手能力源（只含能力字段；展示层不得混入） */
export interface AssistantCapabilityConfig {
  id: string | null;
  enabledTools: readonly string[];
  memoryEnabled: boolean;
  /** v7.53：有效知识库（用于 knowledge_search 派生与指纹；缺省规范化空集合） */
  knowledgeBaseIds?: readonly string[];
  /** v7.53：技能身份（进指纹；缺省空集合） */
  skillNames?: readonly string[];
  /** v7.53：主模型/备用链标识（进指纹；脱敏 ID，不含密钥） */
  modelId?: string | null;
  fallbackModelIds?: readonly string[];
  /** v7.53：能力作用域显式覆盖（缺省按数组兼容映射） */
  scopes?: AssistantCapabilityScopeOverrides;
}

/** 聊天运行时隐式能力输入（由运行时 deps 派生，纯布尔/名称列表） */
export interface CapabilityRuntimeInputs {
  /** 已发布流程工具名（按声明顺序） */
  flowTools?: readonly string[];
  /** 记忆工作区工具可用 */
  memoryWorkspace?: boolean;
  /** 桌宠表演桥可用 */
  pet?: boolean;
  /** v7.56：桌宠指挥模式（只读窄工具面 wbfm_help/describe/explain + 可选 pet 工具） */
  ops?: boolean;
}

/** 会话类型显式附加能力（task 内置桌面 / meeting 只读工具 / collab 子域展开） */
export interface CapabilitySessionTool {
  name: string;
  reason: string;
}

export interface CompileCapabilityViewInput {
  session: CapabilitySession;
  assistant?: AssistantCapabilityConfig | null;
  /** chat：是否注入已发布流程工具（缺省 true；轻量回合/私聊可关） */
  includeFlows?: boolean;
  /** chat：运行时隐式能力 */
  runtime?: CapabilityRuntimeInputs;
  /** 会话类型附加能力 */
  sessionTools?: readonly CapabilitySessionTool[];
  /** collab：父运行能力快照；提供时子工具必须落在父快照内（child ⊆ parent） */
  parentAllowedTools?: readonly string[] | null;
  /** 安全上下文：仅进入来源指纹，不改变 allowedTools */
  permissionMode?: string | null;
  policyLimitedTools?: readonly string[];
  /** chat：助手显式工具可解析性门（与运行时 resolveTool 同源；缺省全部可解析） */
  isResolvable?: (name: string) => boolean;
  /** v7.53：有效能力作用域输入（统一委托 shared resolveEffectiveCapabilityView） */
  assistantScopes?: AssistantCapabilityScopeOverrides | null;
  globalDefaults?: GlobalCapabilityDefaults | null;
  enabledSkillNames?: readonly string[] | null;
  knownSkillNames?: readonly string[] | null;
  skillTools?: Readonly<Record<string, readonly string[]>> | null;
  toolCandidates?: readonly CapabilityToolCandidate[] | null;
  mcpServerStatus?: Readonly<Record<string, CapabilityMcpServerStatus>> | null;
  projectScope?: ProjectCapabilityScopeRule | null;
  effectiveKnowledgeBaseIds?: readonly string[] | null;
  knowledgeBaseSources?: Readonly<Record<string, KnowledgeBaseSource>> | null;
  assistantKnowledgeScope?: KnowledgeScopeMode | null;
  supportsTools?: boolean;
  /** v7.53：运行时已算好的有效能力视图（缺省由上面输入委托 shared 解析） */
  effectiveCapability?: EffectiveCapabilityView | null;
}

export interface SessionCapabilityView {
  session: CapabilitySession;
  assistantId: string | null;
  allowedTools: string[];
  entries: CapabilityToolEntry[];
  /** collab：落在父快照之外被拒绝的子工具名 */
  deniedTools: string[];
  /** sha256(规范化输入 + 允许工具集)，不含提示词/参数/密钥 */
  sourceFingerprint: string;
  /** v7.53：全部候选能力（含被拦项与来源/原因；展示/审计/指纹同源） */
  effectiveCapability: EffectiveCapabilityView;
  /** v7.53：被拦工具（配置/派生工具不可用原因） */
  blockedTools: BlockedCapabilityTool[];
}

/** 任务模式内置桌面能力（与 task-launcher 既有基线同序同项） */
export const TASK_COMPUTER_BUILTIN_TOOLS = [
  'screen_snapshot',
  'mouse_move',
  'mouse_click',
  'mouse_scroll',
  'keyboard_type',
  'keyboard_press',
  'window_list',
  'window_focus',
  'app_launch',
  'uia_list',
  'browser_open',
  'browser_read',
  'browser_snapshot',
  'browser_observe',
  'browser_click',
  'browser_type',
  'browser_close',
  'desktop_observe',
] as const;

/** 记忆工作区工具注入顺序（与 memoryTools 数组一致，测试锁定） */
export const CHAT_MEMORY_TOOLS = [
  'memory_list',
  'memory_read',
  'memory_search',
  'memory_write',
  'memory_append',
  'memory_link',
  'memory_history',
  'memory_delete',
  'memory_restore',
  'memory_propose_change',
] as const;

/** 桌宠表演工具注入顺序（与 PET_PERFORM_TOOLS 数组一致，测试锁定） */
export const CHAT_PET_TOOLS = [
  'pet_capabilities',
  'pet_say',
  'pet_act',
  'pet_prop',
  'pet_stage',
  'pet_perform',
  'pet_comfort',
  'pet_config',
  'pet_approach',
] as const;

/** 协作 desktop 工具域展开清单（与 executor-adapter DESKTOP_BUILTIN_TOOLS 同序同项） */
export const COLLAB_DESKTOP_SCOPE_TOOLS = [
  'screen_snapshot',
  'mouse_move',
  'mouse_click',
  'mouse_scroll',
  'keyboard_type',
  'keyboard_press',
  'window_list',
  'window_focus',
  'app_launch',
  'uia_list',
] as const;

/** 从助手视图只抽取能力字段（展示字段一律丢弃，避免误入指纹/计算） */
export function assistantCapabilityOf(assistant: {
  id?: string | null;
  enabledTools?: readonly string[] | null;
  memoryEnabled?: boolean | null;
  knowledgeBaseIds?: readonly string[] | null;
  skillNames?: readonly string[] | null;
  modelId?: string | null;
  fallbackModelId?: string | null;
  fallbackModelIds?: readonly string[] | null;
}): AssistantCapabilityConfig {
  const chain = Array.isArray(assistant.fallbackModelIds)
    ? assistant.fallbackModelIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : assistant.fallbackModelId
      ? [assistant.fallbackModelId]
      : [];
  return {
    id: assistant.id ?? null,
    enabledTools: Array.isArray(assistant.enabledTools) ? [...assistant.enabledTools] : [],
    memoryEnabled: Boolean(assistant.memoryEnabled),
    knowledgeBaseIds: Array.isArray(assistant.knowledgeBaseIds)
      ? [...assistant.knowledgeBaseIds]
      : [],
    skillNames: Array.isArray(assistant.skillNames) ? [...assistant.skillNames] : [],
    modelId: assistant.modelId ?? null,
    fallbackModelIds: chain,
  };
}
