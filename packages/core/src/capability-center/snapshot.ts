import {
  createMcpServerRepository,
  createModelRepository,
  createProviderRepository,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import type {
  CapabilityReadinessSnapshot,
  CapabilitySignals,
  CapabilitySettingsView,
} from '@wbfm/shared/capabilities';
import type { SecretCipher } from '../secrets/cipher';
import { readVoiceSettings } from '../voice/voice-settings';
import { createSearchCredentialStore } from '../services/search/search-credentials';
import type { SettingsService } from '../services/settings/settings-service';

export interface VoiceReadinessSignals {
  localTtsReady: boolean;
  localAsrReady: boolean;
  onlineTtsReady: boolean;
}

export interface ClientReadinessSignals {
  /** 前端是否运行在桌面端（Web 无桌宠窗口，缺省 true） */
  desktopBridge?: boolean;
  /** 桌宠窗口当前是否打开（未知时省略，不催促） */
  petWindowOpen?: boolean;
}

export interface CollectSnapshotInput {
  db: DatabaseInstance;
  cipher: SecretCipher;
  settingsService: SettingsService;
  voiceSignals: VoiceReadinessSignals;
  clientSignals?: ClientReadinessSignals;
  now?: number;
}

/** 采集真实设置/模型/搜索凭据/MCP 数量并拼成共享就绪快照（纯数据，不做 UI 判断） */
export function collectReadinessSnapshot(input: CollectSnapshotInput): CapabilityReadinessSnapshot {
  const { db, cipher, settingsService, voiceSignals, clientSignals } = input;
  const settingsRepo = createSettingsRepository(db);
  const appSettings = settingsService.get();
  const voiceSettings = readVoiceSettings(settingsRepo);

  const providers = createProviderRepository(db).list();
  const enabledProviderIds = new Set(
    providers.filter((provider) => provider.enabled).map((provider) => provider.id),
  );
  const models = createModelRepository(db);
  const usableChatModels = models
    .listByCapability('chat')
    .filter((model) => enabledProviderIds.has(model.providerId));
  const usableEmbeddingModels = models
    .listByCapability('embedding')
    .filter((model) => enabledProviderIds.has(model.providerId));
  const chatDefault = appSettings.defaultChatModelId ?? null;
  const embeddingDefault = appSettings.defaultEmbeddingModelId ?? null;

  const searchSettings = appSettings.searchSettings;
  let searchReady = false;
  if (searchSettings) {
    if (searchSettings.provider === 'searxng') {
      searchReady = searchSettings.endpoint.trim().length > 0;
    } else if (searchSettings.provider === 'brave' || searchSettings.provider === 'tavily') {
      const store = createSearchCredentialStore({ db, cipher });
      searchReady = Boolean(store.get(searchSettings.provider));
    } else if (searchSettings.provider === 'mock') {
      searchReady = true;
    }
  }

  const mcpServerCount = createMcpServerRepository(db, { codec: cipher })
    .list()
    .filter((server) => server.enabled).length;

  const signals: CapabilitySignals = {
    chatModelReady: Boolean(chatDefault && usableChatModels.some((model) => model.id === chatDefault)),
    hasUsableChatModel: usableChatModels.length > 0,
    embeddingModelReady: Boolean(
      embeddingDefault && usableEmbeddingModels.some((model) => model.id === embeddingDefault),
    ),
    hasUsableEmbeddingModel: usableEmbeddingModels.length > 0,
    localTtsReady: voiceSignals.localTtsReady,
    localAsrReady: voiceSignals.localAsrReady,
    onlineTtsReady: voiceSignals.onlineTtsReady,
    desktopBridge: clientSignals?.desktopBridge !== false,
    ...(clientSignals?.petWindowOpen !== undefined
      ? { petWindowOpen: clientSignals.petWindowOpen }
      : {}),
    searchReady,
    mcpServerCount,
  };

  const settings: CapabilitySettingsView = {
    app: {
      defaultChatModelId: appSettings.defaultChatModelId,
      defaultEmbeddingModelId: appSettings.defaultEmbeddingModelId,
      selfMemoryEnabled: appSettings.selfMemoryEnabled,
      selfReflectEnabled: appSettings.selfReflectEnabled,
      selfIdleExpressionEnabled: appSettings.selfIdleExpressionEnabled,
      selfInitiativeEnabled: appSettings.selfInitiativeEnabled,
      memoryWorkspaceEnabled: appSettings.memoryWorkspaceEnabled,
      memoryWorkspaceDreamingEnabled: appSettings.memoryWorkspaceDreamingEnabled,
      eventsEnabled: appSettings.eventsEnabled,
    },
    voice: {
      ttsEnabled: voiceSettings.ttsEnabled,
      ttsEngine: voiceSettings.ttsEngine,
      ttsModel: voiceSettings.ttsModel,
      asrEnabled: voiceSettings.asrEnabled,
      asrEngine: voiceSettings.asrEngine,
      inputMode: voiceSettings.inputMode,
      avatarEnabled: voiceSettings.avatarEnabled,
      petEnabled: voiceSettings.petEnabled,
      proactiveEnabled: voiceSettings.proactiveEnabled,
    },
  };

  return { settings, signals, generatedAt: input.now ?? Date.now() };
}
