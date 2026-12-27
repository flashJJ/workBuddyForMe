import { createSettingsRepository } from '@wbfm/database';
import { settingsUpdateSchema, voiceSettingsUpdateSchema } from '@wbfm/shared/schemas';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../../services/base/deps';
import { createSettingsService } from '../../../services/settings';
import { patchVoiceSettings, readVoiceSettings } from '../../../voice/voice-settings';
import { diffFields, fromError, parseWith, type Args } from './shared';

/** v7.61：config.set-pet / config.set-sound / config.set-memory（复用 voice KV 与 settings 服务） */

const VOICE_PET_KEYS = [
  'petClickThrough',
  'petPresenceEnabled',
  'petPresenceSensitivity',
  'petTypingEnabled',
  'petScenePropsEnabled',
  'petPrivacyMode',
  'petRoamingEnabled',
  'petRoamingScope',
  'petRoamingPausePolicy',
  'proactiveEnabled',
  'proactiveIdleSeconds',
] as const;

const APP_PET_KEYS = [
  'doNotDisturbEnabled',
  'doNotDisturbStartHour',
  'doNotDisturbEndHour',
  'interactionLinesEnabled',
] as const;

const APP_SOUND_KEYS = [
  'workSoundDone',
  'workSoundError',
  'workSoundApproval',
  'eventsEnabled',
  'eventFrequencyTier',
] as const;

const APP_MEMORY_KEYS = [
  'memoryEventRetentionDays',
  'memoryWorkspaceEnabled',
  'memoryWorkspaceDreamingEnabled',
  'memoryWorkspaceAutoApproveT1',
  'memoryWorkspaceT1ReviewHours',
  'memoryWorkspaceDailyTokenBudget',
] as const;

function pick(args: Args, keys: readonly string[]): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const key of keys) if (args[key] !== undefined) patch[key] = args[key];
  return patch;
}

function pickRecord(source: object, keys: readonly string[]): Record<string, unknown> {
  const record = source as Record<string, unknown>;
  const view: Record<string, unknown> = {};
  for (const key of keys) view[key] = record[key];
  return view;
}

function parseSettingsPatch(args: Args, keys: readonly string[]) {
  return parseWith(settingsUpdateSchema, pick(args, keys));
}

/** config.set-pet：语音/桌宠侧字段 + 应用侧勿扰/互动短句，双存储校验后一次提交 */
export function previewPetSettingsCommand(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const voicePatch = parseWith(voiceSettingsUpdateSchema, pick(args, VOICE_PET_KEYS)) as Record<string, unknown>;
    const appPatch = parseSettingsPatch(args, APP_PET_KEYS) as Record<string, unknown>;
    const voiceBefore = pickRecord(readVoiceSettings(createSettingsRepository(deps.db)), VOICE_PET_KEYS);
    const appBefore = pickRecord(createSettingsService(deps).get(), APP_PET_KEYS);
    const changes = [
      ...diffFields(voiceBefore, { ...voiceBefore, ...voicePatch }, Object.keys(voicePatch)),
      ...diffFields(appBefore, { ...appBefore, ...appPatch }, Object.keys(appPatch)),
    ];
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'pet_settings',
        summary: changes.length > 0 ? `将更新桌宠行为设置：${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runPetSettingsCommand(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const voicePatch = parseWith(voiceSettingsUpdateSchema, pick(args, VOICE_PET_KEYS));
    const appPatch = parseSettingsPatch(args, APP_PET_KEYS);
    const updatedVoice = Object.keys(voicePatch).length > 0
      ? patchVoiceSettings(createSettingsRepository(deps.db), voicePatch)
      : readVoiceSettings(createSettingsRepository(deps.db));
    const service = createSettingsService(deps);
    const updatedApp = Object.keys(appPatch).length > 0 ? service.update(appPatch) : service.get();
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        voice: pickRecord(updatedVoice, VOICE_PET_KEYS),
        app: pickRecord(updatedApp, APP_PET_KEYS),
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

function previewAppOnly(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
  keys: readonly string[],
  entity: string,
  title: string,
): WbfmOpsResult {
  try {
    const patch = parseSettingsPatch(args, keys) as Record<string, unknown>;
    const before = pickRecord(createSettingsService(deps).get(), keys);
    const changes = diffFields(before, { ...before, ...patch }, Object.keys(patch));
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity,
        summary: changes.length > 0 ? `将更新${title}：${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

function runAppOnly(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
  keys: readonly string[],
  viewKey: string,
): WbfmOpsResult {
  try {
    const patch = parseSettingsPatch(args, keys) as Record<string, unknown>;
    const service = createSettingsService(deps);
    const before = pickRecord(service.get(), keys);
    const updated = service.update(patch);
    const after = pickRecord(updated, keys);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        [viewKey]: after,
        changes: diffFields(before, after, Object.keys(patch)),
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewSoundSettingsCommand(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  return previewAppOnly(deps, commandId, args, APP_SOUND_KEYS, 'sound_settings', '提示音与事件偏好');
}

export function runSoundSettingsCommand(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  return runAppOnly(deps, commandId, args, APP_SOUND_KEYS, 'sound');
}

export function previewMemorySettingsCommand(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  return previewAppOnly(deps, commandId, args, APP_MEMORY_KEYS, 'memory_settings', '记忆工作区设置');
}

export function runMemorySettingsCommand(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  return runAppOnly(deps, commandId, args, APP_MEMORY_KEYS, 'memory');
}
