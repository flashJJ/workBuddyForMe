import {
  createModelRepository,
  createProviderRepository,
  type DatabaseInstance,
  type SettingsRepository,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { DEMO_PROVIDER_ID, PROVIDER_PRESETS } from '@wbfm/shared/constants';
import type { VoiceSettingsUpdateInput } from '@wbfm/shared/schemas';
import {
  getCapabilitySpec,
  getFixActionSpec,
  type CapabilityRepairResult,
  type PackApplyResult,
} from '@wbfm/shared/capabilities';
import type { SettingsService } from '../services/settings/settings-service';
import { recordMilestone } from '../services/base/milestones';
import { readVoiceSettings, patchVoiceSettings } from '../voice/voice-settings';
import type { VoiceReadinessSignals } from './snapshot';

export interface RepairDeps {
  db: DatabaseInstance;
  settingsService: SettingsService;
  settingsRepo: SettingsRepository;
  applyPack: (packId: string, options?: { force?: boolean }) => PackApplyResult;
  voiceDownloadStarter?: (input: { kind: 'asr' | 'tts'; model?: 'melo' | 'kokoro' | 'matcha' }) => boolean;
  voiceSignals?: VoiceReadinessSignals;
}

export interface RepairInput {
  capabilityId: string;
  action: string;
  params?: Record<string, unknown>;
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function findPresetEmbeddingModel(baseUrl: string) {
  const normalized = normalizeBaseUrl(baseUrl);
  for (const preset of PROVIDER_PRESETS) {
    if (normalizeBaseUrl(preset.baseUrl) !== normalized) continue;
    const model = preset.models.find((item) => item.capabilities.includes('embedding'));
    if (model) return { preset, model };
  }
  return null;
}

/** 校验能力与修复动作的归属关系（未知/不适用一律拒绝） */
export function assertFixActionAllowed(capabilityId: string, action: string): void {
  const capability = getCapabilitySpec(capabilityId);
  const actionSpec = getFixActionSpec(action);
  if (!capability || !actionSpec) {
    throw ApiError.validation(`未知的能力或修复动作：${capabilityId} / ${action}`);
  }
  if (!actionSpec.targets.includes(capability.id) || !capability.fixActions.includes(actionSpec.id)) {
    throw ApiError.validation(`修复动作 ${actionSpec.id} 不适用于能力 ${capability.id}`);
  }
}

/**
 * 执行一键修复动作（v7.14）。
 * 只使用用户已有供应商/模型或预设补齐，不代管 Key、不自动产生付费调用。
 */
export function executeRepairAction(input: RepairInput, deps: RepairDeps): CapabilityRepairResult {
  assertFixActionAllowed(input.capabilityId, input.action);
  const capabilityId = input.capabilityId as CapabilityRepairResult['capabilityId'];
  const action = input.action as CapabilityRepairResult['action'];
  const { db, settingsService, settingsRepo } = deps;
  const providers = createProviderRepository(db);
  const models = createModelRepository(db);
  const enabledProviderIds = new Set(providers.list().filter((p) => p.enabled).map((p) => p.id));

  const bindEmbeddingIfMissing = (): boolean => {
    const current = settingsService.get();
    const usable = models
      .listByCapability('embedding')
      .filter((model) => enabledProviderIds.has(model.providerId));
    if (current.defaultEmbeddingModelId && usable.some((m) => m.id === current.defaultEmbeddingModelId)) {
      return false;
    }
    if (usable.length > 0) {
      const target = usable.find((model) => model.providerId !== DEMO_PROVIDER_ID) ?? usable[0]!;
      settingsService.update({ defaultEmbeddingModelId: target.id });
      recordMilestone(db, 'firstModelReadyAt');
      return true;
    }
    for (const provider of providers.list()) {
      if (!provider.enabled || provider.id === DEMO_PROVIDER_ID) continue;
      const found = findPresetEmbeddingModel(provider.baseUrl);
      if (!found) continue;
      const existing = models
        .listByProvider(provider.id)
        .find((model) => model.modelId === found.model.modelId);
      const created =
        existing ??
        models.create({
          providerId: provider.id,
          modelId: found.model.modelId,
          displayName: found.model.modelId,
          capabilities: found.model.capabilities,
          contextWindow: null,
        });
      settingsService.update({ defaultEmbeddingModelId: created.id });
      recordMilestone(db, 'firstModelReadyAt');
      return true;
    }
    throw ApiError.validation(
      '未找到可用的嵌入模型：请先添加支持向量能力的供应商（如阿里云百炼/智谱/OpenAI）或手动添加 embedding 模型',
    );
  };

  switch (action) {
    case 'open-onboarding':
      return { capabilityId, action, changed: false, clientAction: 'open-onboarding' };

    case 'open-pet-window': {
      const voice = readVoiceSettings(settingsRepo);
      const changed = voice.petEnabled !== true;
      if (changed) patchVoiceSettings(settingsRepo, { petEnabled: true });
      recordMilestone(db, 'firstPetReadyAt');
      return { capabilityId, action, changed, clientAction: 'open-pet-window' };
    }

    case 'apply-companion-pack': {
      const result = deps.applyPack('desktop-companion');
      return {
        capabilityId,
        action,
        changed: result.appliedFields.length > 0,
        detail: `陪伴包 v${result.version} 已应用${result.appliedFields.length}项`,
      };
    }

    case 'bind-default-model': {
      const current = settingsService.get();
      const usable = models
        .listByCapability('chat')
        .filter((model) => enabledProviderIds.has(model.providerId));
      if (current.defaultChatModelId && usable.some((m) => m.id === current.defaultChatModelId)) {
        return { capabilityId, action, changed: false, detail: '默认对话模型已绑定' };
      }
      const target = usable.find((model) => model.providerId !== DEMO_PROVIDER_ID) ?? usable[0];
      if (!target) {
        throw ApiError.validation('没有可用的对话模型：请先添加供应商并添加对话模型');
      }
      settingsService.update({ defaultChatModelId: target.id });
      recordMilestone(db, 'firstModelReadyAt');
      return { capabilityId, action, changed: true, detail: `已绑定默认对话模型：${target.displayName}` };
    }

    case 'add-embedding-model': {
      const changed = bindEmbeddingIfMissing();
      return {
        capabilityId,
        action,
        changed,
        detail: changed ? '已绑定可用的嵌入模型' : '默认嵌入模型已绑定',
      };
    }

    case 'switch-tts-to-edge': {
      const voice = readVoiceSettings(settingsRepo);
      const patch: VoiceSettingsUpdateInput = { ttsEngine: 'edge', ttsEnabled: true };
      const changed = voice.ttsEngine !== 'edge' || voice.ttsEnabled !== true;
      if (changed) patchVoiceSettings(settingsRepo, patch);
      return { capabilityId, action, changed, detail: '已切换到微软 Edge 在线音色（免下载）' };
    }

    case 'enable-voice-quickstart': {
      const voice = readVoiceSettings(settingsRepo);
      const signals = deps.voiceSignals ?? {
        localTtsReady: false,
        localAsrReady: false,
        onlineTtsReady: false,
      };
      let engine = voice.ttsEngine;
      if (engine === 'tencent' && !signals.onlineTtsReady) engine = 'edge';
      else if (engine === 'sherpa_onnx' && !signals.localTtsReady) engine = 'edge';
      else if (engine === 'none') engine = signals.localTtsReady ? 'sherpa_onnx' : 'edge';
      const patch: VoiceSettingsUpdateInput = {
        ttsEnabled: true,
        asrEnabled: true,
        inputMode: 'vad',
        ttsEngine: engine,
      };
      const changed =
        voice.ttsEnabled !== true ||
        voice.asrEnabled !== true ||
        voice.inputMode !== 'vad' ||
        voice.ttsEngine !== engine;
      if (changed) patchVoiceSettings(settingsRepo, patch);
      return { capabilityId, action, changed, detail: '已开启语音对话（免手模式）' };
    }

    case 'start-offline-voice-pack': {
      if (!deps.voiceDownloadStarter) {
        throw ApiError.validation('当前环境无法启动离线语音包下载');
      }
      const voice = readVoiceSettings(settingsRepo);
      const asrStarted = deps.voiceDownloadStarter({ kind: 'asr' });
      const ttsStarted = deps.voiceDownloadStarter({ kind: 'tts', model: voice.ttsModel });
      return {
        capabilityId,
        action,
        changed: false,
        started: { asr: asrStarted, tts: ttsStarted },
        detail: '已开始后台准备离线语音包（进度见语音设置）',
      };
    }
  }
}
