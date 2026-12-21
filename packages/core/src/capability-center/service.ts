import { createSettingsRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import {
  CAPABILITY_PACKS,
  buildPackPatch,
  evaluateCapabilityReadiness,
  getPackSpec,
  getPackUpgrades,
  settingFieldId,
  type AppliedPackRecord,
  type CapabilityPackId,
  type CapabilityPacksState,
  type CapabilityReadinessResponse,
  type CapabilityRepairResult,
  type PackApplyResult,
} from '@wbfm/shared/capabilities';
import type { SettingsUpdateInput, VoiceSettingsUpdateInput } from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../services/base/deps';
import { createSettingsService } from '../services/settings/settings-service';
import { readVoiceSettings, patchVoiceSettings } from '../voice/voice-settings';
import { readPacksState, writePacksState } from './packs-store';
import { collectReadinessSnapshot, type ClientReadinessSignals, type VoiceReadinessSignals } from './snapshot';
import { executeRepairAction } from './repair';

export interface CapabilityCenterOptions {
  /** 按需采集语音模型就绪信号（本地文件/TTS 引擎状态）；缺省按未就绪保守处理 */
  voiceSignals?: () => Promise<VoiceReadinessSignals> | VoiceReadinessSignals;
  /** 启动离线语音包后台下载（web 端注入 VoiceRuntime.startDownload） */
  voiceDownloadStarter?: (input: { kind: 'asr' | 'tts'; model?: 'melo' | 'kokoro' | 'matcha' }) => boolean;
  now?: () => number;
}

export interface ReadinessQuery {
  clientSignals?: ClientReadinessSignals;
  voiceSignals?: VoiceReadinessSignals;
}

export interface ApplyPackInput {
  packId: string;
  force?: boolean;
}

export interface RepairCapabilityInput {
  capabilityId: string;
  action: string;
  params?: Record<string, unknown>;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  return Object.is(a, b);
}

function recordsEqual(
  a: { version: number; fields: string[]; values: Record<string, unknown>; overrides: string[] },
  b: { version: number; fields: string[]; values: Record<string, unknown>; overrides: string[] },
): boolean {
  if (a.version !== b.version) return false;
  if (a.fields.length !== b.fields.length || a.fields.some((field, index) => field !== b.fields[index])) {
    return false;
  }
  if (
    a.overrides.length !== b.overrides.length ||
    a.overrides.some((field, index) => field !== b.overrides[index])
  ) {
    return false;
  }
  const aKeys = Object.keys(a.values);
  const bKeys = Object.keys(b.values);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => key in b.values && valuesEqual(a.values[key], b.values[key]));
}

/**
 * v7.14 能力中心服务：就绪采集/傻瓜包应用/一键修复的唯一写入通道。
 * 首启、设置 6 卡、ReadyGate 与功能空态统一走这里，禁止页面各自维护开关集合。
 */
export function createCapabilityCenterService(deps: ServiceDeps, options: CapabilityCenterOptions = {}) {
  const settingsRepo = createSettingsRepository(deps.db);
  const settingsService = createSettingsService(deps);
  const now = options.now ?? (() => Date.now());

  const applyPack = (input: ApplyPackInput): PackApplyResult => {
    const pack = getPackSpec(input.packId);
    if (!pack) throw ApiError.validation(`未知傻瓜包：${input.packId}`);
    const patch = buildPackPatch(pack.id);
    const state = readPacksState(settingsRepo);
    const previous = state.applied[pack.id];
    const force = input.force === true;
    const currentApp = settingsService.get() as unknown as Record<string, unknown>;
    const currentVoice = readVoiceSettings(settingsRepo) as unknown as Record<string, unknown>;
    const readCurrent = (domain: 'app' | 'voice', key: string): unknown =>
      (domain === 'app' ? currentApp : currentVoice)[key];

    const appPatch: Record<string, unknown> = {};
    const voicePatch: Record<string, unknown> = {};
    const values: Record<string, unknown> = { ...(previous?.values ?? {}) };
    const overrideSet = new Set(previous?.overrides ?? []);
    const fieldIds: string[] = [];
    const appliedFields: string[] = [];
    const skippedFields: string[] = [];
    const unchangedFields: string[] = [];

    for (const field of patch.fields) {
      const fieldId = settingFieldId(field);
      fieldIds.push(fieldId);
      const current = readCurrent(field.domain, field.key);
      const previouslyManaged = previous?.fields.includes(fieldId) ?? false;
      const previousValue = previous?.values[fieldId];
      // 当前值已等于目标值：无需写也不触发覆盖判定（幂等）
      if (valuesEqual(current, field.value)) {
        values[fieldId] = field.value;
        unchangedFields.push(fieldId);
        continue;
      }
      const userChanged = previouslyManaged && !valuesEqual(current, previousValue);
      const upgradeNewField =
        Boolean(previous) && !previouslyManaged && current !== undefined && current !== null && current !== false;
      if (!force && previous && (overrideSet.has(fieldId) || userChanged || upgradeNewField)) {
        skippedFields.push(fieldId);
        overrideSet.add(fieldId);
        values[fieldId] = current;
        continue;
      }
      overrideSet.delete(fieldId);
      values[fieldId] = field.value;
      if (field.domain === 'app') appPatch[field.key] = field.value;
      else voicePatch[field.key] = field.value;
      appliedFields.push(fieldId);
    }

    if (Object.keys(appPatch).length > 0) {
      settingsService.update(appPatch as SettingsUpdateInput);
    }
    if (Object.keys(voicePatch).length > 0) {
      patchVoiceSettings(settingsRepo, voicePatch as VoiceSettingsUpdateInput);
    }

    const uniqueFields = [...new Set(fieldIds)];
    const nextRecord: AppliedPackRecord = {
      version: pack.version,
      appliedAt: previous?.appliedAt ?? now(),
      fields: uniqueFields,
      values,
      overrides: [...overrideSet].filter((fieldId) => uniqueFields.includes(fieldId)),
    };
    const recordChanged = !previous || !recordsEqual(previous, nextRecord);
    if (!previous || recordChanged) {
      nextRecord.appliedAt = now();
      const nextState: CapabilityPacksState = {
        version: 1,
        applied: { ...state.applied, [pack.id]: nextRecord },
      };
      writePacksState(settingsRepo, nextState);
      return {
        packId: pack.id,
        version: pack.version,
        changed: true,
        appliedFields,
        skippedFields,
        unchangedFields,
        state: nextState,
      };
    }
    return {
      packId: pack.id,
      version: pack.version,
      changed: false,
      appliedFields,
      skippedFields,
      unchangedFields,
      state,
    };
  };

  const getReadiness = async (query: ReadinessQuery = {}): Promise<CapabilityReadinessResponse> => {
    let voiceSignals = query.voiceSignals;
    if (!voiceSignals && options.voiceSignals) voiceSignals = await options.voiceSignals();
    if (!voiceSignals) voiceSignals = { localTtsReady: false, localAsrReady: false, onlineTtsReady: false };
    const snapshot = collectReadinessSnapshot({
      db: deps.db,
      cipher: deps.cipher,
      settingsService,
      voiceSignals,
      clientSignals: query.clientSignals,
      now: now(),
    });
    const result = evaluateCapabilityReadiness(snapshot);
    const state = readPacksState(settingsRepo);
    return {
      ...result,
      appliedPacks: state,
      pendingUpgrades: getPackUpgrades(state),
      packs: CAPABILITY_PACKS,
    };
  };

  const repair = async (input: RepairCapabilityInput): Promise<CapabilityRepairResult> => {
    let voiceSignals = options.voiceSignals ? await options.voiceSignals() : undefined;
    if (!voiceSignals) voiceSignals = { localTtsReady: false, localAsrReady: false, onlineTtsReady: false };
    return executeRepairAction(
      { capabilityId: input.capabilityId, action: input.action, params: input.params },
      {
        db: deps.db,
        settingsService,
        settingsRepo,
        applyPack: (packId, opts) => applyPack({ packId, force: opts?.force }),
        voiceDownloadStarter: options.voiceDownloadStarter,
        voiceSignals,
      },
    );
  };

  return { getReadiness, applyPack, repair };
}

export type CapabilityCenterService = ReturnType<typeof createCapabilityCenterService>;

export type { CapabilityPackId };
