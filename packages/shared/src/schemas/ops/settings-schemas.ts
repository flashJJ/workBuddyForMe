/** 设置契约子 schema（从 schemas/ops/settings.ts 外提，守 260 行预警） */
import { z } from 'zod';
import {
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
import { RELATIONSHIP_LEVEL_NAMES } from '../chat/relationship-level';
import { CAPABILITY_SCOPE_MODES } from '../../capability-scope/index';
import { SCHEMA_LIMITS } from '../../constants/schema-limits/index';

/** v7.53：能力作用域三态（继承全局默认 / 显式选择 / 关闭） */
export const capabilityScopeModeSchema = z.enum(CAPABILITY_SCOPE_MODES);

/** v7.53：助手能力作用域显式覆盖（settings KV assistantCapabilityScopes[assistantId]） */
export const assistantCapabilityScopeOverrideSchema = z.object({
  knowledge: capabilityScopeModeSchema.optional(),
  skills: capabilityScopeModeSchema.optional(),
  tools: capabilityScopeModeSchema.optional(),
});

/** v7.53：项目能力收紧规则（只缩小不扩权；缺省/空数组=不收紧） */
export const projectCapabilityScopeRuleSchema = z.object({
  allowedTools: z
    .array(z.string().trim().min(1))
    .max(SCHEMA_LIMITS.GLOBAL_DEFAULT_TOOLS)
    .optional(),
  allowedSkills: z
    .array(z.string().trim().min(1))
    .max(SCHEMA_LIMITS.GLOBAL_DEFAULT_SKILLS)
    .optional(),
});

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
