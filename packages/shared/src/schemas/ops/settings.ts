import { z } from 'zod';
import { SCHEMA_LIMITS } from '../../constants/schema-limits';
import {
  LANGUAGES,
  THEMES,
  THEME_IDS,
  CONTEXT_MESSAGES_MIN,
  CONTEXT_MESSAGES_MAX,
  GLOBAL_APPEND_PROMPT_MAX,
} from '../../constants/index';
import { backgroundSettingsUpdateSchema } from '../media/background';
import { stagePreferencesSchema } from './stage-preferences';
import {
  CAPABILITY_SIGNATURE_POLICIES,
  CAPABILITY_TRUSTED_KEYS_MAX,
  capabilityTrustedKeySchema,
} from '../capability/capability';
import { agentPolicySchema } from '../agent/agent-policy';
import { sandboxSettingsSchema } from '../flow/sandbox';
import {
  SUBAGENT_CLI_ARG_MAX,
  SUBAGENT_CLI_ARGS_MAX,
  SUBAGENT_CLI_OUTPUT_MAX_BYTES,
  SUBAGENT_CLI_OUTPUT_MIN_BYTES,
  SUBAGENT_CLI_TIMEOUT_MAX_MS,
  SUBAGENT_CLI_TIMEOUT_MIN_MS,
} from '../agent/subagent';
import { BRANCH_LIMIT_RANGES } from '../../types/branch';
import {
  INTERACTION_GRAPH_OVERRIDES_MAX, interactionGraphEntrySchema,
  searchSettingsSchema, voiceFavoriteSchema,
  assistantCapabilityScopeOverrideSchema, projectCapabilityScopeRuleSchema,
} from './settings-schemas';

export * from './settings-schemas';

export const settingsUpdateSchema = z.object({
  defaultChatModelId: z.string().trim().min(1).nullable().optional(),
  defaultEmbeddingModelId: z.string().trim().min(1).nullable().optional(),
  theme: z.enum(THEMES).optional(),
  // v1.8 命名主题（缺省 stellar；非 stellar 主题明暗由注册表固定）
  themeId: z.enum(THEME_IDS).optional(),
  language: z.enum(LANGUAGES).optional(),
  hasOnboarded: z.boolean().optional(),
  // v7.14 设置页模式：simple=普通 6 卡（缺省）/ advanced=全部旧面板
  settingsMode: z.enum(['simple', 'advanced']).optional(),
  // v7.52 全局默认知识库（上下文并集基座；助手空数组默认继承；读时由 core 钳制去重）
  globalDefaultKnowledgeBaseIds: z
    .array(z.string().trim().min(1))
    .max(SCHEMA_LIMITS.GLOBAL_DEFAULT_KNOWLEDGE_BASES)
    .optional(),
  // v7.53 全局默认能力集合与助手/项目作用域（settings KV；读时由 core 钳制）
  globalDefaultSkillNames: z
    .array(z.string().trim().min(1))
    .max(SCHEMA_LIMITS.GLOBAL_DEFAULT_SKILLS)
    .optional(),
  globalDefaultToolNames: z
    .array(z.string().trim().min(1))
    .max(SCHEMA_LIMITS.GLOBAL_DEFAULT_TOOLS)
    .optional(),
  globalDefaultMcpServerNames: z
    .array(z.string().trim().min(1))
    .max(SCHEMA_LIMITS.GLOBAL_DEFAULT_MCP_SERVERS)
    .optional(),
  assistantCapabilityScopes: z
    .record(z.string().min(1).max(200), assistantCapabilityScopeOverrideSchema)
    .refine(
      (map) => Object.keys(map).length <= SCHEMA_LIMITS.CAPABILITY_SCOPE_RECORDS,
      '助手能力作用域覆盖条数超限',
    )
    .optional(),
  projectCapabilityScopes: z
    .record(z.string().min(1).max(200), projectCapabilityScopeRuleSchema)
    .refine(
      (map) => Object.keys(map).length <= SCHEMA_LIMITS.CAPABILITY_SCOPE_RECORDS,
      '项目能力作用域条数超限',
    )
    .optional(),
  // v1.3 知识检索（缺省由 core 检索层给默认值：混合开/阈值 0.55/上限 8）
  hybridRetrievalEnabled: z.boolean().optional(),
  retrievalMinSimilarity: z.number().min(0).max(1).optional(),
  retrievalMaxChunks: z.number().int().min(1).max(20).optional(),
  // v2.29 关系检索多跳边界（缺省 2 跳 / 12 条边；服务层统一收窄）
  knowledgeRelationMaxHops: z.number().int().min(1).max(3).optional(),
  knowledgeRelationMaxEdges: z.number().int().min(4).max(24).optional(),
  // v1.3 编译优先检索路由（缺省 true；关=静态知识层零差异回落）
  compileRoutingEnabled: z.boolean().optional(),
  // v1.3 M4 知识编译调度
  autoCompile: z.boolean().optional(),
  compileWithLlm: z.boolean().optional(),
  compileModelId: z.string().trim().min(1).nullable().optional(),
  // v1.6 情绪内核总开关（缺省视为 true；关闭后不注入/不解析/不写情绪状态）
  emotionEnabled: z.boolean().optional(),
  // v2.0 关系等级（养成）开关（缺省视为 true；关闭后冻结等级演算/检查点/展示与解锁，
  // 不影响 v1.6 intimacy/trust 原始分；与 emotionEnabled 独立，可分别关闭）
  relationshipEnabled: z.boolean().optional(),
  // v1.6 M5 互动本地短句（摸头/久别迎接；缺省视为 true，关闭只留无声音的表情动作）
  interactionLinesEnabled: z.boolean().optional(),
  // v2.2 勿扰时段（缺省开启 23:00–06:00；关闭后任何时段都可交互）
  doNotDisturbEnabled: z.boolean().optional(),
  doNotDisturbStartHour: z.number().int().min(0).max(23).optional(),
  doNotDisturbEndHour: z.number().int().min(0).max(23).optional(),
  // v2.3 交互动画图覆盖条目（≤50；非法条目服务端丢弃）
  interactionGraphOverrides: z
    .array(interactionGraphEntrySchema)
    .max(INTERACTION_GRAPH_OVERRIDES_MAX)
    .optional(),
  // v2.3 内置动画图条目的停用列表（≤50；未知 id 服务端丢弃，见 isBuiltinEntryId）
  interactionGraphDisabledEntryIds: z
    .array(z.string().trim().min(1).max(80))
    .max(INTERACTION_GRAPH_OVERRIDES_MAX)
    .optional(),
  // v1.7 剧情事件总开关（缺省视为 true；出口/勿扰/对话锁仍由导演层兜底）
  eventsEnabled: z.boolean().optional(),
  // v1.7 主动频率档（冷却系数 1.5/1/0.6；缺省 standard）
  eventFrequencyTier: z.enum(['low', 'standard', 'high']).optional(),
  // v1.7 被用户停用的内置剧本 id（单条停用；缺省空=全部启用）
  disabledEventIds: z.array(z.string().min(3).max(80)).max(50).optional(),
  // v2.0 M3 系统事件感知授权（解锁/锁屏/系统空闲计时；缺省 false，必须用户显式开启。
  // 关闭时仅用应用内活动回落；原始信号不落盘，只产出剧本触发）
  systemEventAwarenessEnabled: z.boolean().optional(),
  // v1.8 M3：上下文条数（服务端钳制 2–50；先条数裁剪再 token 预算裁剪）
  contextMessageCount: z.number().int().min(CONTEXT_MESSAGES_MIN).max(CONTEXT_MESSAGES_MAX).optional(),
  // v4.8：装配前预判压缩（历史超水位先压缩；缺省 true）
  contextPreflightCompactEnabled: z.boolean().optional(),
  // v4.20：长会话分块/虚拟化渲染（缺省 true；关闭后与 v4.19 一致）
  chatVirtualizationEnabled: z.boolean().optional(),
  // v4.8：小模型意图识别（缺省 false；modelId=null 跟随默认对话模型）
  intentClassifierEnabled: z.boolean().optional(),
  intentClassifierModelId: z.string().trim().min(1).nullable().optional(),
  // v1.8 M3：全局追加提示词（固定注入在角色卡之后、情绪段之前；空串=无内容）
  globalAppendPrompt: z.string().max(GLOBAL_APPEND_PROMPT_MAX).optional(),
  /** v1.8 M3：全局追加开关（内容为空时开关无效；缺省 false） */
  globalAppendPromptEnabled: z.boolean().optional(),
  // v1.8 M4：音色收藏（M3 仅冻结契约，≤20 条）
  voiceFavorites: z.array(voiceFavoriteSchema).max(SCHEMA_LIMITS.VOICE_FAVORITES).optional(),
  // v2.7：桌宠工作汇报（工作信号订阅、气泡、提示音、减少动态、待机节奏）
  workSignalEnabled: z.boolean().optional(),
  workBubbleMode: z.enum(['auto', 'always', 'hidden']).optional(),
  workSoundDone: z.boolean().optional(),
  workSoundError: z.boolean().optional(),
  workSoundApproval: z.boolean().optional(),
  workReduceMotion: z.boolean().optional(),
  workIdlePacing: z.enum(['quiet', 'standard', 'lively']).optional(),
  // v4.4 M1：背景与壁纸（main/stage/pet 三作用域；主窗口含聊天/整屏互斥模式）
  background: backgroundSettingsUpdateSchema.optional(),
  // v6.2 M4：观众侧舞台偏好（镜头/灯光/衣橱试点；脚本 cue 仍可覆盖）
  stagePreferences: stagePreferencesSchema.optional(),
  // v2.11 外部代理（本地 CLI；默认关，命令为空时不注册提供方）
  subagentCliEnabled: z.boolean().optional(),
  // v5.2 工具宿主沙箱策略（缺省 sandbox；网络默认允许）
  sandboxSettings: sandboxSettingsSchema.optional(),
  subagentCliCommand: z.string().trim().max(500).optional(),
  subagentCliArgs: z
    .array(z.string().max(SUBAGENT_CLI_ARG_MAX))
    .max(SUBAGENT_CLI_ARGS_MAX)
    .optional(),
  subagentCliTimeoutMs: z
    .number()
    .int()
    .min(SUBAGENT_CLI_TIMEOUT_MIN_MS)
    .max(SUBAGENT_CLI_TIMEOUT_MAX_MS)
    .optional(),
  subagentCliMaxOutputBytes: z
    .number()
    .int()
    .min(SUBAGENT_CLI_OUTPUT_MIN_BYTES)
    .max(SUBAGENT_CLI_OUTPUT_MAX_BYTES)
    .optional(),
  // v2.12 能力包签名（默认 warn；信任库 ≤20，id 唯一）
  capabilitySignaturePolicy: z.enum(CAPABILITY_SIGNATURE_POLICIES).optional(),
  capabilityTrustedKeys: z
    .array(capabilityTrustedKeySchema)
    .max(CAPABILITY_TRUSTED_KEYS_MAX)
    .refine(
      (keys) => new Set(keys.map((key) => key.id)).size === keys.length,
      '信任公钥 id 不能重复',
    )
    .optional(),
  // v2.13 Agent 治理策略（deny wins；读取时由 core 钳制）
  agentPolicy: agentPolicySchema.optional(),
  // v4.7 P1：复杂任务执行前计划确认（缺省 true）
  agentPlanReviewEnabled: z.boolean().optional(),
  // v2.17 联网搜索（缺省关闭；endpoint 在 core 读取时做 SSRF 校验）
  searchSettings: searchSettingsSchema.optional(),
  // v2.28 记忆审计保留期（30/90/180 天或 0=永久；缺省 90）
  memoryEventRetentionDays: z
    .union([z.literal(0), z.literal(30), z.literal(90), z.literal(180)])
    .optional(),
  // v5.3 记忆工作区：开关、dreaming、信任与预算（缺省由 core 读常量）
  memoryWorkspaceEnabled: z.boolean().optional(),
  memoryWorkspaceDreamingEnabled: z.boolean().optional(),
  memoryWorkspaceAutoApproveT1: z.boolean().optional(),
  memoryWorkspaceT1ReviewHours: z.number().int().min(0).max(168).optional(),
  memoryWorkspaceDailyTokenBudget: z.number().int().min(1000).max(2_000_000).optional(),
  memoryWorkspaceDashboardMaxTokens: z.number().int().min(100).max(10_000).optional(),
  memoryWorkspaceRecallMaxTokens: z.number().int().min(100).max(10_000).optional(),
  // v5.4：工作区限额与版本保留（缺省由 core 读常量）
  memoryWorkspaceMaxFileBytes: z.number().int().min(4096).max(1_048_576).optional(),
  memoryWorkspaceMaxTotalBytes: z.number().int().min(65536).max(33_554_432).optional(),
  memoryWorkspaceMaxFiles: z.number().int().min(20).max(5000).optional(),
  memoryWorkspaceRevisionRetention: z.number().int().min(10).max(1000).optional(),
  // v5.8 桌宠自我：记忆/反思/自发小动作/主动发起（缺省由 core 常量兜底）
  selfMemoryEnabled: z.boolean().optional(),
  selfReflectEnabled: z.boolean().optional(),
  selfIdleExpressionEnabled: z.boolean().optional(),
  selfInitiativeEnabled: z.boolean().optional(),
  selfInitiativeDailyLimit: z.number().int().min(1).max(80).optional(),
  selfInitiativeMinGapMinutes: z.number().int().min(30).max(1440).optional(),
  // v2.21 分支四项上限（缺省由 core 读 BRANCH_LIMITS；范围见 BRANCH_LIMIT_RANGES）
  branchMaxConcurrent: z
    .number()
    .int()
    .min(BRANCH_LIMIT_RANGES.maxConcurrent.min)
    .max(BRANCH_LIMIT_RANGES.maxConcurrent.max)
    .optional(),
  branchMaxDepth: z
    .number()
    .int()
    .min(BRANCH_LIMIT_RANGES.maxDepth.min)
    .max(BRANCH_LIMIT_RANGES.maxDepth.max)
    .optional(),
  branchMaxChildren: z
    .number()
    .int()
    .min(BRANCH_LIMIT_RANGES.maxChildren.min)
    .max(BRANCH_LIMIT_RANGES.maxChildren.max)
    .optional(),
  branchTokenBudget: z
    .number()
    .int()
    .min(BRANCH_LIMIT_RANGES.maxTreeTokens.min)
    .max(BRANCH_LIMIT_RANGES.maxTreeTokens.max)
    .optional(),
  // v2.4 M1：演示模式开关（开启时建内置 demo 供应商与 mock 模型；关闭时清理）
  demoModeEnabled: z.boolean().optional(),
  // v2.4 M1 T7：TTFV 里程碑（显式传 null 即清除；仅时间戳，不含对话内容）
  firstLaunchAt: z.number().int().nonnegative().nullable().optional(),
  firstModelReadyAt: z.number().int().nonnegative().nullable().optional(),
  firstAnswerAt: z.number().int().nonnegative().nullable().optional(),
  ttfvMs: z.number().int().nullable().optional(),
  // v7.14：陪伴里程碑（仅时间戳；显式传 null 即清除）
  firstPetReadyAt: z.number().int().nonnegative().nullable().optional(),
  firstVoiceHeardAt: z.number().int().nonnegative().nullable().optional(),
});
export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;
