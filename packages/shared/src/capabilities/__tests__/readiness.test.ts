import { describe, expect, it } from 'vitest';
import {
  actionableCapabilities,
  evaluateCapabilityReadiness,
  findReadiness,
  type CapabilityReadinessSnapshot,
} from '../index';

function baseSnapshot(): CapabilityReadinessSnapshot {
  return {
    settings: {
      app: {
        selfMemoryEnabled: true,
        selfReflectEnabled: true,
        selfIdleExpressionEnabled: true,
        selfInitiativeEnabled: false,
        memoryWorkspaceEnabled: true,
        eventsEnabled: true,
      },
      voice: {
        ttsEnabled: false,
        ttsEngine: 'sherpa_onnx',
        asrEnabled: false,
        avatarEnabled: false,
        petEnabled: false,
        proactiveEnabled: false,
      },
    },
    signals: {
      chatModelReady: true,
      hasUsableChatModel: true,
      embeddingModelReady: true,
      hasUsableEmbeddingModel: true,
      localTtsReady: true,
      localAsrReady: true,
      onlineTtsReady: true,
      desktopBridge: true,
      searchReady: false,
      mcpServerCount: 0,
    },
    generatedAt: 1000,
  };
}

describe('v7.14 能力就绪纯函数', () => {
  it('聊天：无模型 blocked→open-onboarding；有模型未绑定 degraded→bind-default-model', () => {
    const blocked = baseSnapshot();
    blocked.signals.chatModelReady = false;
    blocked.signals.hasUsableChatModel = false;
    const blockedResult = evaluateCapabilityReadiness(blocked);
    expect(findReadiness(blockedResult, 'chat')).toMatchObject({
      status: 'blocked',
      reasonKey: 'capabilityCenter.reasons.chat.noModel',
      fix: { action: 'open-onboarding', executor: 'client' },
    });
    // 依赖 chat 的能力降级并给出原因
    expect(findReadiness(blockedResult, 'memory')?.status).toBe('degraded');
    expect(findReadiness(blockedResult, 'script')?.reasonKey).toBe(
      'capabilityCenter.reasons.script.localTheaterOnly',
    );

    const unbound = baseSnapshot();
    unbound.signals.chatModelReady = false;
    unbound.settings.voice.avatarEnabled = true;
    const unboundResult = evaluateCapabilityReadiness(unbound);
    expect(findReadiness(unboundResult, 'chat')).toMatchObject({
      status: 'degraded',
      fix: { action: 'bind-default-model', executor: 'server' },
    });
    // chat 只是 degraded（兜底可用）时不拖累陪伴能力
    expect(findReadiness(unboundResult, 'avatar')?.status).toBe('ready');
  });

  it('语音：关闭为 off；Edge 直接 ready；本地缺失 degraded 给下载；腾讯缺凭据给切 Edge', () => {
    const off = evaluateCapabilityReadiness(baseSnapshot());
    expect(findReadiness(off, 'tts')).toMatchObject({ status: 'off' });
    expect(findReadiness(off, 'asr')).toMatchObject({ status: 'off' });

    const edge = baseSnapshot();
    edge.settings.voice.ttsEnabled = true;
    edge.settings.voice.ttsEngine = 'edge';
    expect(findReadiness(evaluateCapabilityReadiness(edge), 'tts')?.status).toBe('ready');

    const local = baseSnapshot();
    local.settings.voice.ttsEnabled = true;
    local.settings.voice.ttsEngine = 'sherpa_onnx';
    local.signals.localTtsReady = false;
    expect(findReadiness(evaluateCapabilityReadiness(local), 'tts')).toMatchObject({
      status: 'degraded',
      reasonKey: 'capabilityCenter.reasons.tts.localMissing',
      fix: { action: 'start-offline-voice-pack' },
    });

    const tencent = baseSnapshot();
    tencent.settings.voice.ttsEnabled = true;
    tencent.settings.voice.ttsEngine = 'tencent';
    tencent.signals.onlineTtsReady = false;
    expect(findReadiness(evaluateCapabilityReadiness(tencent), 'tts')).toMatchObject({
      status: 'degraded',
      reasonKey: 'capabilityCenter.reasons.tts.cloudMissing',
      fix: { action: 'switch-tts-to-edge' },
    });

    const asr = baseSnapshot();
    asr.settings.voice.asrEnabled = true;
    asr.signals.localAsrReady = false;
    expect(findReadiness(evaluateCapabilityReadiness(asr), 'asr')).toMatchObject({
      status: 'blocked',
      fix: { action: 'start-offline-voice-pack' },
    });
  });

  it('桌宠：Web 无桌面桥为 off；桌面窗口未开 degraded 给打开动作', () => {
    const web = baseSnapshot();
    web.settings.voice.petEnabled = true;
    web.signals.desktopBridge = false;
    expect(findReadiness(evaluateCapabilityReadiness(web), 'pet')).toMatchObject({
      status: 'off',
      reasonKey: 'capabilityCenter.reasons.pet.desktopOnly',
    });

    const desktop = baseSnapshot();
    desktop.settings.voice.petEnabled = true;
    desktop.signals.petWindowOpen = false;
    expect(findReadiness(evaluateCapabilityReadiness(desktop), 'pet')).toMatchObject({
      status: 'degraded',
      fix: { action: 'open-pet-window', executor: 'client' },
    });
  });

  it('记忆：embedding 缺失时 degraded 并指到补 embedding；可选能力未配置保持 off', () => {
    const snapshot = baseSnapshot();
    snapshot.signals.embeddingModelReady = false;
    snapshot.signals.hasUsableEmbeddingModel = false;
    const result = evaluateCapabilityReadiness(snapshot);
    expect(findReadiness(result, 'memory')).toMatchObject({
      status: 'degraded',
      reasonKey: 'capabilityCenter.reasons.memory.needsEmbedding',
      fix: { action: 'add-embedding-model' },
    });
    expect(findReadiness(result, 'embedding')).toMatchObject({
      status: 'degraded',
      optional: true,
    });
    expect(findReadiness(result, 'search')?.status).toBe('off');
    expect(findReadiness(result, 'mcp')?.status).toBe('off');
  });

  it('actionableCapabilities 只列出必需且需处理的能力', () => {
    const snapshot = baseSnapshot();
    snapshot.signals.chatModelReady = false;
    snapshot.signals.hasUsableChatModel = false;
    snapshot.signals.embeddingModelReady = false;
    snapshot.signals.hasUsableEmbeddingModel = false;
    const result = evaluateCapabilityReadiness(snapshot);
    const actionable = actionableCapabilities(result).map((item) => item.id);
    expect(actionable).toContain('chat');
    expect(actionable).toContain('memory');
    expect(actionable).not.toContain('embedding');
    expect(actionable).not.toContain('search');
  });

  it('缺省 eventsEnabled/memoryWorkspaceEnabled 视为开启（与 schema 缺省语义一致）', () => {
    const snapshot = baseSnapshot();
    snapshot.settings.app = { selfReflectEnabled: true };
    snapshot.settings.voice = { ttsEnabled: false };
    const result = evaluateCapabilityReadiness(snapshot);
    expect(findReadiness(result, 'script')?.status).toBe('ready');
    expect(findReadiness(result, 'memory')?.status).toBe('ready');
    expect(findReadiness(result, 'self')?.status).toBe('ready');
  });
});
