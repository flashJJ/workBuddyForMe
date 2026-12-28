import { ApiError } from '@wbfm/shared/errors';
import { type AppSettings } from '@wbfm/shared/types';
import {
  interactionGraphEntrySchema,
  INTERACTION_GRAPH_OVERRIDES_MAX,
  isBuiltinEntryId,
  sandboxSettingsSchema,
  SUBAGENT_CLI_ARG_MAX,
  SUBAGENT_CLI_ARGS_MAX,
  SUBAGENT_CLI_OUTPUT_DEFAULT_BYTES,
  SUBAGENT_CLI_OUTPUT_MAX_BYTES,
  SUBAGENT_CLI_OUTPUT_MIN_BYTES,
  SUBAGENT_CLI_TIMEOUT_DEFAULT_MS,
  SUBAGENT_CLI_TIMEOUT_MAX_MS,
  SUBAGENT_CLI_TIMEOUT_MIN_MS,
  CAPABILITY_SIGNATURE_POLICIES,
  CAPABILITY_TRUSTED_KEYS_MAX,
  capabilityTrustedKeySchema,
  resolveAgentPolicy,
  type CapabilitySignaturePolicy,
  type CapabilityTrustedKey,
  type InteractionGraphOverride,
  type SettingsUpdateInput,
} from '@wbfm/shared/schemas';
import { assertTrustedKeysImportable } from '../../capabilities/signature';
import { agentPolicyHash } from '../../governance/policy';
import { resolveSearchSettings } from '../search';
import {
  createModelRepository,
  createSettingsRepository,
} from '@wbfm/database';
import type { ServiceDeps } from '../base/deps';
import { disableDemoMode, enableDemoMode } from '../provider/demo-provider';
import { recordMilestone } from '../base/milestones';
import { SANDBOX_DEFAULTS } from '@wbfm/shared/constants';
import {
  resolveContextMessageCount,
  resolveGlobalDefaultKnowledgeBaseIds,
  resolveMemoryEventRetentionDays,
} from './settings-resolvers';
import { clampCapabilityScopePatch, resolveCapabilityScopeSettings } from './settings-resolvers';

const SETTINGS_KEY = 'app-settings';

import { DEFAULT_SETTINGS } from './settings-defaults';
export { DEFAULT_SETTINGS } from './settings-defaults';


/** 服务端钳制签名策略：手改 settings_kv 的非法值一律回落 warn */
export function resolveCapabilitySignaturePolicy(value: unknown): CapabilitySignaturePolicy {
  return typeof value === 'string' &&
    (CAPABILITY_SIGNATURE_POLICIES as readonly string[]).includes(value)
    ? (value as CapabilitySignaturePolicy)
    : 'warn';
}

/** 服务端钳制信任库：丢弃形状非法与重复 id，最多 20 条（PEM 可用性在写入时校验） */
export function resolveCapabilityTrustedKeys(value: unknown): CapabilityTrustedKey[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const keys: CapabilityTrustedKey[] = [];
  for (const item of value) {
    const parsed = capabilityTrustedKeySchema.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    keys.push(parsed.data);
    if (keys.length >= CAPABILITY_TRUSTED_KEYS_MAX) break;
  }
  return keys;
}

/** 服务端钳制上下文条数：settings_kv 可被手改/旧值污染，越界一律回落默认 */
export {
  resolveContextMessageCount,
  resolveGlobalDefaultKnowledgeBaseIds,
  resolveMemoryEventRetentionDays,
} from './settings-resolvers';

/** 全局追加仅在开关开且内容非空白时生效 */
export function resolveGlobalAppendPrompt(settings: AppSettings): string | null {
  if (settings.globalAppendPromptEnabled !== true) return null;
  const text = settings.globalAppendPrompt?.trim();
  return text ? text : null;
}

/**
 * 服务端钳制交互动画图覆盖：settings_kv 可被手改，逐条校验（触发键 / 动作条目 id / 条件），
 * 非法条目直接丢弃（不影响其余条目），并截断到上限。
 */
export function resolveInteractionGraphOverrides(value: unknown): InteractionGraphOverride[] {
  if (!Array.isArray(value)) return [];
  const out: InteractionGraphOverride[] = [];
  for (const item of value) {
    const parsed = interactionGraphEntrySchema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
    if (out.length >= INTERACTION_GRAPH_OVERRIDES_MAX) break;
  }
  return out;
}

/**
 * 服务端钳制「停用内置条目」列表：未知 id（内置条目被移除 / 手改 settings_kv）丢弃并去重。
 */
export function resolveInteractionGraphDisabledEntryIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !isBuiltinEntryId(item) || out.includes(item)) continue;
    out.push(item);
    if (out.length >= INTERACTION_GRAPH_OVERRIDES_MAX) break;
  }
  return out;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** v2.11：外部代理参数（手改 settings_kv 时截断越界项，不让脏值进入 spawn） */
export function resolveSubagentCliArgs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.slice(0, SUBAGENT_CLI_ARG_MAX))
    .slice(0, SUBAGENT_CLI_ARGS_MAX);
}

export function resolveSubagentCliTimeoutMs(value: unknown): number {
  return clampInt(
    value,
    SUBAGENT_CLI_TIMEOUT_MIN_MS,
    SUBAGENT_CLI_TIMEOUT_MAX_MS,
    SUBAGENT_CLI_TIMEOUT_DEFAULT_MS,
  );
}

export function resolveSubagentCliMaxOutputBytes(value: unknown): number {
  return clampInt(
    value,
    SUBAGENT_CLI_OUTPUT_MIN_BYTES,
    SUBAGENT_CLI_OUTPUT_MAX_BYTES,
    SUBAGENT_CLI_OUTPUT_DEFAULT_BYTES,
  );
}

export function createSettingsService({ db, audit }: ServiceDeps) {
  const settings = createSettingsRepository(db);
  const models = createModelRepository(db);

  const ensureModelExists = (id: string | null, label: string) => {
    if (id !== null && !models.findById(id)) {
      throw ApiError.validation(`${label}不存在：${id}`);
    }
  };

  return {
    get(): AppSettings {
      const merged = { ...DEFAULT_SETTINGS, ...settings.getJson(SETTINGS_KEY, {}) };
      // 服务端钳制为准：手改 settings_kv 的越界条数不进对话管线
      merged.contextMessageCount = resolveContextMessageCount(merged.contextMessageCount);
      merged.interactionGraphOverrides = resolveInteractionGraphOverrides(
        merged.interactionGraphOverrides,
      );
      merged.interactionGraphDisabledEntryIds = resolveInteractionGraphDisabledEntryIds(
        merged.interactionGraphDisabledEntryIds,
      );
      merged.subagentCliEnabled = merged.subagentCliEnabled === true;
      merged.subagentCliCommand = (merged.subagentCliCommand ?? '').trim();
      merged.subagentCliArgs = resolveSubagentCliArgs(merged.subagentCliArgs);
      merged.subagentCliTimeoutMs = resolveSubagentCliTimeoutMs(merged.subagentCliTimeoutMs);
      merged.subagentCliMaxOutputBytes = resolveSubagentCliMaxOutputBytes(
        merged.subagentCliMaxOutputBytes,
      );
      merged.capabilitySignaturePolicy = resolveCapabilitySignaturePolicy(
        merged.capabilitySignaturePolicy,
      );
      merged.capabilityTrustedKeys = resolveCapabilityTrustedKeys(merged.capabilityTrustedKeys);
      merged.agentPolicy = resolveAgentPolicy(merged.agentPolicy);
      merged.searchSettings = resolveSearchSettings(merged.searchSettings);
      merged.sandboxSettings = sandboxSettingsSchema.safeParse(merged.sandboxSettings).success
        ? sandboxSettingsSchema.parse(merged.sandboxSettings)
        : { ...SANDBOX_DEFAULTS };
      merged.memoryEventRetentionDays = resolveMemoryEventRetentionDays(
        merged.memoryEventRetentionDays,
      );
      merged.globalDefaultKnowledgeBaseIds = resolveGlobalDefaultKnowledgeBaseIds(merged.globalDefaultKnowledgeBaseIds);
      resolveCapabilityScopeSettings(merged);
      return merged;
    },

    /** v2.4 M1 T7：进入应用即记录首次启动时间（首写优先；供 TTFV 计算） */
    markFirstLaunch(): void {
      recordMilestone(db, 'firstLaunchAt');
    },

    update(patch: SettingsUpdateInput): AppSettings {
      const current = this.get();
      const effective: SettingsUpdateInput = { ...patch };
      let demoJustEnabled = false;

      // 演示模式供应商/模型副作用与校验、设置写入同事务，失败整体回滚
      const apply = db.transaction(() => {
        // v2.4 M1：演示模式开关与内置 demo 供应商/模型联动
        if (patch.demoModeEnabled === true && current.demoModeEnabled !== true) {
          const demo = enableDemoMode(db);
          demoJustEnabled = true;
          if (effective.defaultChatModelId === undefined) effective.defaultChatModelId = demo.chatModelId;
          if (effective.defaultEmbeddingModelId === undefined) {
            effective.defaultEmbeddingModelId = demo.embedModelId;
          }
        } else if (patch.demoModeEnabled === false && current.demoModeEnabled === true) {
          const removed = disableDemoMode(db);
          // 默认模型指向被删的 demo 模型时清空，避免悬空引用（关闭即无残留）
          if (effective.defaultChatModelId === undefined && current.defaultChatModelId === removed.chatModelId) {
            effective.defaultChatModelId = null;
          }
          if (
            effective.defaultEmbeddingModelId === undefined &&
            current.defaultEmbeddingModelId === removed.embedModelId
          ) {
            effective.defaultEmbeddingModelId = null;
          }
        }

        ensureModelExists(effective.defaultChatModelId ?? null, '默认对话模型');
        ensureModelExists(effective.defaultEmbeddingModelId ?? null, '默认嵌入模型');
        ensureModelExists(effective.compileModelId ?? null, '编译增强模型');
        ensureModelExists(effective.intentClassifierModelId ?? null, '意图识别模型');
        if (effective.globalDefaultKnowledgeBaseIds !== undefined)
          effective.globalDefaultKnowledgeBaseIds = resolveGlobalDefaultKnowledgeBaseIds(effective.globalDefaultKnowledgeBaseIds);
        clampCapabilityScopePatch(effective);
        if (patch.capabilityTrustedKeys !== undefined) {
          assertTrustedKeysImportable(patch.capabilityTrustedKeys);
        }
        const next = { ...current, ...effective };
        settings.setJson(SETTINGS_KEY, next);
        // v2.4 M1 T7：里程碑必须在本次 setJson 之后记录，否则会被上面这行覆盖
        if (demoJustEnabled) recordMilestone(db, 'firstModelReadyAt');
        return next;
      });
      const next = apply();
      // v2.13 M3：策略变更写审计（旧 / 新哈希；失败不阻断保存，账本是旁路证据）
      if (effective.agentPolicy !== undefined) {
        const nextHash = agentPolicyHash(resolveAgentPolicy(next.agentPolicy));
        const prevHash = current.agentPolicy
          ? agentPolicyHash(resolveAgentPolicy(current.agentPolicy))
          : null;
        audit?.safeAppend({
          kind: 'policy_updated',
          actor: 'user',
          decision: 'allow',
          policyHash: nextHash,
          outcome: prevHash ? `${prevHash} -> ${nextHash}` : nextHash,
        });
      }
      return demoJustEnabled ? this.get() : next;
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
