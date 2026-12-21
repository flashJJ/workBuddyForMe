import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createModelRepository,
  createProviderRepository,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { createModelService } from '../../services/provider/model-service';
import { resolveChatTargetForModelId } from '../../chat/context/model-resolver';
import { resolveEmbeddingTarget } from '../../ingestion/embedding-target';
import { readVoiceSettings, patchVoiceSettings } from '../../voice/voice-settings';
import { createCapabilityCenterService } from '../service';

function seedProvider(db: DatabaseInstance, baseUrl = 'https://api.deepseek.com/v1') {
  return createProviderRepository(db).create({
    name: 'P',
    protocol: 'openai-compatible',
    baseUrl,
    apiKeyCipher: null,
    enabled: true,
    sortOrder: 0,
  });
}

describe('v7.14 自动默认与修复动作', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let deps: ServiceDeps;
  let settingsRepo: ReturnType<typeof createSettingsRepository>;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-self-heal-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    cipher = createWebCipher();
    deps = { db, cipher } as ServiceDeps;
    settingsRepo = createSettingsRepository(db);
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('新增模型自动绑定默认（仅空值），第二个模型不覆盖', () => {
    const provider = seedProvider(db);
    const models = createModelService(deps);
    const chat1 = models.add(provider.id, { modelId: 'deepseek-chat', capabilities: ['chat'] });
    expect(createSettingsService(deps).get().defaultChatModelId).toBe(chat1.id);
    models.add(provider.id, { modelId: 'deepseek-reasoner', capabilities: ['chat'] });
    expect(createSettingsService(deps).get().defaultChatModelId).toBe(chat1.id);

    const embed = models.add(provider.id, {
      modelId: 'text-embedding-v3',
      capabilities: ['embedding'],
    });
    expect(createSettingsService(deps).get().defaultEmbeddingModelId).toBe(embed.id);
  });

  it('对话/嵌入解析兜底：默认未绑定或悬空时回退首个可用模型，无模型仍报原错误', () => {
    const provider = seedProvider(db);
    const model = createModelRepository(db).create({
      providerId: provider.id,
      modelId: 'deepseek-chat',
      capabilities: ['chat'],
      contextWindow: null,
    });
    const embed = createModelRepository(db).create({
      providerId: provider.id,
      modelId: 'text-embedding-v3',
      capabilities: ['embedding'],
      contextWindow: null,
    });
    // 清空默认模拟旧用户
    createSettingsService(deps).update({ defaultChatModelId: null, defaultEmbeddingModelId: null });
    expect(resolveChatTargetForModelId(deps, null).model.id).toBe(model.id);
    expect(resolveEmbeddingTarget(deps)?.model.id).toBe(embed.id);
    // 默认指向已删除 id 时也兜底
    createSettingsRepository(db).setJson('app-settings', {
      defaultChatModelId: 'missing-id',
      defaultEmbeddingModelId: 'missing-id',
    });
    expect(resolveChatTargetForModelId(deps, null).model.id).toBe(model.id);
    expect(resolveEmbeddingTarget(deps)?.model.id).toBe(embed.id);
  });

  it('无任何模型时：对话解析抛出可读错误；修复 open-onboarding 返回客户端动作', async () => {
    expect(() => resolveChatTargetForModelId(deps, null)).toThrow(/未配置对话模型/);
    const service = createCapabilityCenterService(deps);
    const readiness = await service.getReadiness();
    const chat = readiness.capabilities.find((item) => item.id === 'chat')!;
    expect(chat.status).toBe('blocked');
    expect(chat.fix?.action).toBe('open-onboarding');
    const repair = await service.repair({ capabilityId: 'chat', action: 'open-onboarding' });
    expect(repair.clientAction).toBe('open-onboarding');
  });

  it('bind-default-model / add-embedding-model 修复：绑定已有可用模型', async () => {
    const provider = seedProvider(db);
    const models = createModelRepository(db);
    const chat = models.create({
      providerId: provider.id,
      modelId: 'deepseek-chat',
      capabilities: ['chat'],
      contextWindow: null,
    });
    const embed = models.create({
      providerId: provider.id,
      modelId: 'text-embedding-v3',
      capabilities: ['embedding'],
      contextWindow: null,
    });
    settingsRepo.setJson('app-settings', { defaultChatModelId: null, defaultEmbeddingModelId: null });
    const service = createCapabilityCenterService(deps);
    const bound = await service.repair({ capabilityId: 'chat', action: 'bind-default-model' });
    expect(bound.changed).toBe(true);
    expect(createSettingsService(deps).get().defaultChatModelId).toBe(chat.id);
    const embedded = await service.repair({ capabilityId: 'embedding', action: 'add-embedding-model' });
    expect(embedded.changed).toBe(true);
    expect(createSettingsService(deps).get().defaultEmbeddingModelId).toBe(embed.id);
    // 再次执行幂等
    expect((await service.repair({ capabilityId: 'chat', action: 'bind-default-model' })).changed).toBe(
      false,
    );
  });

  it('add-embedding-model 按供应商预设补建缺失的 embedding 模型', async () => {
    const provider = seedProvider(db, 'https://dashscope.aliyuncs.com/compatible-mode/v1');
    createModelRepository(db).create({
      providerId: provider.id,
      modelId: 'qwen-plus',
      capabilities: ['chat'],
      contextWindow: null,
    });
    const service = createCapabilityCenterService(deps);
    const result = await service.repair({ capabilityId: 'embedding', action: 'add-embedding-model' });
    expect(result.changed).toBe(true);
    const settings = createSettingsService(deps).get();
    const bound = createModelRepository(db).findById(settings.defaultEmbeddingModelId!);
    expect(bound?.modelId).toBe('text-embedding-v3');
  });

  it('语音修复与桌宠修复：Edge 切换、快捷开启、离线下载、打开桌宠（含里程碑）', async () => {
    const started: string[] = [];
    const service = createCapabilityCenterService(deps, {
      voiceSignals: () => ({ localTtsReady: false, localAsrReady: false, onlineTtsReady: false }),
      voiceDownloadStarter: ({ kind, model }) => {
        started.push(`${kind}:${model ?? ''}`);
        return true;
      },
    });
    await service.repair({ capabilityId: 'tts', action: 'switch-tts-to-edge' });
    expect(readVoiceSettings(settingsRepo)).toMatchObject({ ttsEngine: 'edge', ttsEnabled: true });

    patchVoiceSettings(settingsRepo, { ttsEnabled: false, asrEnabled: false, ttsEngine: 'sherpa_onnx' });
    await service.repair({ capabilityId: 'tts', action: 'enable-voice-quickstart' });
    expect(readVoiceSettings(settingsRepo)).toMatchObject({
      ttsEnabled: true,
      asrEnabled: true,
      inputMode: 'vad',
      ttsEngine: 'edge',
    });

    const download = await service.repair({ capabilityId: 'asr', action: 'start-offline-voice-pack' });
    expect(download.started).toEqual({ asr: true, tts: true });
    expect(started).toEqual(['asr:', 'tts:melo']);

    const pet = await service.repair({ capabilityId: 'pet', action: 'open-pet-window' });
    expect(pet.clientAction).toBe('open-pet-window');
    expect(readVoiceSettings(settingsRepo).petEnabled).toBe(true);
    expect(createSettingsService(deps).get().firstPetReadyAt).toBeTypeOf('number');
  });

  it('非法修复动作/能力不匹配一律拒绝', async () => {
    const service = createCapabilityCenterService(deps);
    await expect(
      service.repair({ capabilityId: 'chat', action: 'switch-tts-to-edge' }),
    ).rejects.toThrow(/不适用/);
    await expect(service.repair({ capabilityId: 'unknown', action: 'bind-default-model' })).rejects.toThrow(
      /未知/,
    );
    await expect(service.repair({ capabilityId: 'tts', action: 'make-coffee' })).rejects.toThrow(/未知/);
  });

  it('apply-companion-pack 作为修复动作可一键启用陪伴默认', async () => {
    const service = createCapabilityCenterService(deps, {
      voiceSignals: () => ({ localTtsReady: false, localAsrReady: false, onlineTtsReady: false }),
    });
    const result = await service.repair({ capabilityId: 'memory', action: 'apply-companion-pack' });
    expect(result.changed).toBe(true);
    expect(readVoiceSettings(settingsRepo).petEnabled).toBe(true);
  });
});
