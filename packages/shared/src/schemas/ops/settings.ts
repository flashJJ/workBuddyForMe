import { z } from 'zod';
import {
  LANGUAGES,
  THEMES,
  THEME_IDS,
  CONTEXT_MESSAGES_MIN,
  CONTEXT_MESSAGES_MAX,
  GLOBAL_APPEND_PROMPT_MAX,
  SEARCH_PROVIDER_KINDS,
  SEARCH_KEY_PROVIDERS,
  SEARCH_MAX_RESULTS_MIN,
  SEARCH_MAX_RESULTS_MAX,
  SEARCH_TIMEOUT_MIN_MS,
  SEARCH_TIMEOUT_MAX_MS,
  WEB_FETCH_MAX_BYTES_DEFAULT,
  WEB_FETCH_MAX_BYTES_MIN,
  WEB_FETCH_MAX_BYTES_MAX,
  RESEARCH_DEPTH_MODES,
  RESEARCH_DEPTH_DEFAULT,
} from '../../constants/index';
import { ACTION_CHAIN_IDS } from '../interaction/interaction-chains';
import { isValidTriggerKey } from '../interaction/interaction-graph';
import { motionMoodSchema } from '../media/motion-asset';
import { backgroundSettingsUpdateSchema } from '../media/background';
import { stagePreferencesSchema } from './stage-preferences';
import {
  CAPABILITY_SIGNATURE_POLICIES,
  CAPABILITY_TRUSTED_KEYS_MAX,
  capabilityTrustedKeySchema,
} from '../capability/capability';
import { RELATIONSHIP_LEVEL_NAMES } from '../chat/relationship-level';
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

/** v1.8 M4 音色收藏形状（M3 冻结数据契约；M4 才出 UI） */
export const voiceFavoriteSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1).max(20),
  providerId: z.string().trim().min(1),
  modelId: z.string().trim().min(1),
  voice: z.string().trim().min(1).max(80),
});
export type VoiceFavoriteInput = z.infer<typeof voiceFavoriteSchema>;

/**
 * v2.3：交互动画图的用户覆盖条目（settings JSON 持久化）。
 * chainId 必须在内置动作条目目录内；条件维度为关系等级门槛 / 情绪档位 / 时段。
 */
export const interactionGraphEntrySchema = z.object({
  key: z.string().trim().refine(isValidTriggerKey, { message: 'invalid touch trigger key' }),
  chainId: z.enum(ACTION_CHAIN_IDS),
  condition: z
    .object({
      minLevel: z.enum(RELATIONSHIP_LEVEL_NAMES).optional(),
      mood: motionMoodSchema.optional(),
      hours: z
        .object({
          startHour: z.number().int().min(0).max(23),
          endHour: z.number().int().min(0).max(23),
        })
        .optional(),
    })
    .optional(),
});
export type InteractionGraphOverride = z.infer<typeof interactionGraphEntrySchema>;

/** 覆盖条目上限（防配置膨胀失控） */
export const INTERACTION_GRAPH_OVERRIDES_MAX = 50;

/** v2.17：联网搜索设置（P0 支持 SearXNG / mock；endpoint 在 core 侧再做 SSRF 校验） */
export const searchSettingsSchema = z.object({
  provider: z.enum(SEARCH_PROVIDER_KINDS),
  endpoint: z.string().trim().max(2000).default(''),
  maxResults: z
    .number()
    .int()
    .min(SEARCH_MAX_RESULTS_MIN)
    .max(SEARCH_MAX_RESULTS_MAX)
    .default(5),
  timeoutMs: z
    .number()
    .int()
    .min(SEARCH_TIMEOUT_MIN_MS)
    .max(SEARCH_TIMEOUT_MAX_MS)
    .default(10_000),
  allowPrivateEndpoint: z.boolean().default(false),
  /** 单页抓取上限（字节）；老配置缺省时由 resolveSearchSettings 回落默认值 */
  fetchMaxBytes: z
    .number()
    .int()
    .min(WEB_FETCH_MAX_BYTES_MIN)
    .max(WEB_FETCH_MAX_BYTES_MAX)
    .default(WEB_FETCH_MAX_BYTES_DEFAULT),
  /** v4.11：检索深度（缺省 standard；非法值由 resolveSearchSettings 回落） */
  researchDepth: z.enum(RESEARCH_DEPTH_MODES).default(RESEARCH_DEPTH_DEFAULT),
});
export type SearchSettingsInput = z.infer<typeof searchSettingsSchema>;

/** v2.24：需密钥的搜索服务凭证（只写；读取走脱敏状态接口） */
export const searchCredentialSchema = z.object({
  provider: z.enum(SEARCH_KEY_PROVIDERS),
  apiKey: z.string().trim().min(8, 'API Key 至少 8 个字符').max(500),
});
export type SearchCredentialInput = z.infer<typeof searchCredentialSchema>;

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
  voiceFavorites: z.array(voiceFavoriteSchema).max(20).optional(),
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
