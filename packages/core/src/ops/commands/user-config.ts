import { createModelRepository, createSettingsRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { settingsUpdateSchema, voiceSettingsUpdateSchema } from '@wbfm/shared/schemas';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings';
import { patchVoiceSettings, readVoiceSettings } from '../../voice/voice-settings';
import { fromError, type Args } from './helpers';

/** v7.60：应用常规设置 / 语音与桌宠设置 / 配置总览（复用 settings 服务与 voice 设置存储） */

const VOICE_KEYS = [
  'ttsEnabled',
  'ttsSpeed',
  'ttsSpeakerId',
  'avatarEnabled',
  'petEnabled',
  'petSize',
  'petScale',
  'petOpacity',
  'petQuietMode',
  'proactiveEnabled',
  'proactiveIdleSeconds',
] as const;

const APP_KEYS = [
  'theme',
  'themeId',
  'language',
  'defaultChatModelId',
  'defaultEmbeddingModelId',
  'workBubbleMode',
  'workSignalEnabled',
  'workReduceMotion',
  'workIdlePacing',
] as const;

function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys: readonly string[],
): Array<{ field: string; before: unknown; after: unknown }> {
  return keys
    .filter((key) => after[key] !== undefined && JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map((key) => ({ field: key, before: before[key] ?? null, after: after[key] }));
}

function validationMessage(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  const issue = error.issues[0];
  const path = issue?.path.map(String).join('.') ?? '';
  return `参数无效：${path ? `${path} ` : ''}${issue?.message ?? ''}`.trim();
}

function validateVoicePatch(args: Args) {
  const patch: Record<string, unknown> = {};
  for (const key of VOICE_KEYS) if (args[key] !== undefined) patch[key] = args[key];
  const parsed = voiceSettingsUpdateSchema.safeParse(patch);
  if (!parsed.success) throw ApiError.validation(validationMessage(parsed.error));
  return parsed.data;
}

function validateAppPatch(args: Args) {
  const patch: Record<string, unknown> = {};
  for (const key of APP_KEYS) {
    if (args[key] === undefined) continue;
    // 模型 id 传空字符串表示清除默认绑定（Ops schema 不支持 null 类型）
    if ((key === 'defaultChatModelId' || key === 'defaultEmbeddingModelId') && args[key] === '') {
      patch[key] = null;
    } else {
      patch[key] = args[key];
    }
  }
  const parsed = settingsUpdateSchema.safeParse(patch);
  if (!parsed.success) throw ApiError.validation(validationMessage(parsed.error));
  return parsed.data;
}

function pickVoiceView(settings: ReturnType<typeof readVoiceSettings>) {
  return {
    ttsEnabled: settings.ttsEnabled,
    ttsSpeed: settings.ttsSpeed,
    ttsSpeakerId: settings.ttsSpeakerId,
    avatarEnabled: settings.avatarEnabled,
    petEnabled: settings.petEnabled,
    petSize: settings.petSize,
    petScale: settings.petScale,
    petOpacity: settings.petOpacity,
    petQuietMode: settings.petQuietMode,
    proactiveEnabled: settings.proactiveEnabled,
    proactiveIdleSeconds: settings.proactiveIdleSeconds,
  };
}

function pickAppView(settings: ReturnType<ReturnType<typeof createSettingsService>['get']>) {
  return {
    theme: settings.theme,
    themeId: settings.themeId ?? null,
    language: settings.language,
    defaultChatModelId: settings.defaultChatModelId ?? null,
    defaultEmbeddingModelId: settings.defaultEmbeddingModelId ?? null,
    workBubbleMode: settings.workBubbleMode ?? 'auto',
    workSignalEnabled: settings.workSignalEnabled ?? true,
    workReduceMotion: settings.workReduceMotion ?? false,
    workIdlePacing: settings.workIdlePacing ?? 'standard',
  };
}

/** v7.60：config.describe 只读总览（设置 + 技能/MCP 启停状态；不含密钥/提示词） */
export function describeUserConfig(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  const app = createSettingsService(deps).get();
  const voice = readVoiceSettings(createSettingsRepository(deps.db));
  return {
    ok: true,
    commandId,
    card: 'describe',
    data: {
      app: pickAppView(app),
      voice: pickVoiceView(voice),
      skills: deps.skills
        ? deps.skills.list().map((skill) => ({
            id: skill.id,
            name: skill.name,
            enabled: skill.enabled,
            available: skill.exists && !skill.error,
          }))
        : null,
      mcpServers: deps.mcp
        ? deps.mcp.getServerInfos().map((server) => ({
            id: server.id,
            name: server.name,
            enabled: server.enabled,
            status: server.status,
            toolCount: server.toolCount,
          }))
        : null,
    },
  };
}

export function previewVoiceSettingsCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const patch = validateVoicePatch(args);
    const repo = createSettingsRepository(deps.db);
    const before: Record<string, unknown> = { ...readVoiceSettings(repo) };
    const after: Record<string, unknown> = { ...before, ...patch };
    const changes = diffFields(before, after, Object.keys(patch));
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'voice_settings',
        summary: changes.length > 0 ? `将更新语音/桌宠设置：${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runVoiceSettingsCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const patch = validateVoicePatch(args);
    const repo = createSettingsRepository(deps.db);
    const before: Record<string, unknown> = { ...readVoiceSettings(repo) };
    const updated = patchVoiceSettings(repo, patch);
    const changes = diffFields(before, { ...updated }, Object.keys(patch));
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        changes,
        voice: pickVoiceView(updated),
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewAppSettingsCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const patch = validateAppPatch(args);
    const service = createSettingsService(deps);
    const before = service.get();
    const models = createModelRepository(deps.db);
    const chatModelId = patch.defaultChatModelId;
    if (typeof chatModelId === 'string' && !models.findById(chatModelId)) {
      throw ApiError.validation(`默认对话模型不存在：${chatModelId}`);
    }
    const embeddingModelId = patch.defaultEmbeddingModelId;
    if (typeof embeddingModelId === 'string' && !models.findById(embeddingModelId)) {
      throw ApiError.validation(`默认嵌入模型不存在：${embeddingModelId}`);
    }
    const beforeRecord: Record<string, unknown> = { ...pickAppView(before) };
    const afterRecord: Record<string, unknown> = { ...beforeRecord, ...pickAppView({ ...before, ...patch }) };
    const changes = diffFields(beforeRecord, afterRecord, Object.keys(patch));
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'app_settings',
        summary: changes.length > 0 ? `将更新应用设置：${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runAppSettingsCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const patch = validateAppPatch(args);
    const service = createSettingsService(deps);
    const beforeRecord: Record<string, unknown> = { ...pickAppView(service.get()) };
    const updated = service.update(patch);
    const changes = diffFields(beforeRecord, { ...pickAppView(updated) }, Object.keys(patch));
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        changes,
        settings: pickAppView(updated),
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
