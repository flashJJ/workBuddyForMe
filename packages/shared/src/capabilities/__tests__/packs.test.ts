import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_PACKS,
  buildPackPatch,
  emptyPacksState,
  getPackUpgrades,
  isPackApplied,
  resolveSettingBinding,
  settingFieldId,
  type CapabilityPacksState,
  type CapabilityPackId,
} from '../index';

function snapshotPatch(packId: CapabilityPackId) {
  const patch = buildPackPatch(packId);
  return {
    version: patch.version,
    app: patch.app,
    voice: patch.voice,
    fields: patch.fields.map((field) => `${settingFieldId(field)}@${field.capabilityId}=${String(field.value)}`),
  };
}

describe('v7.14 傻瓜包 patch（治理快照）', () => {
  it('desktop-companion 冻结快照：陪伴默认值与能力归属', () => {
    expect(snapshotPatch('desktop-companion')).toEqual({
      version: 1,
      app: {
        selfMemoryEnabled: true,
        selfReflectEnabled: true,
        selfIdleExpressionEnabled: true,
        selfInitiativeEnabled: true,
        memoryWorkspaceEnabled: true,
        memoryWorkspaceDreamingEnabled: true,
        eventsEnabled: true,
      },
      voice: {
        ttsEnabled: true,
        ttsEngine: 'edge',
        asrEnabled: true,
        inputMode: 'vad',
        avatarEnabled: true,
        petEnabled: true,
        proactiveEnabled: true,
      },
      fields: [
        'voice:avatarEnabled@avatar=true',
        'voice:petEnabled@pet=true',
        'voice:ttsEnabled@tts=true',
        'voice:ttsEngine@tts=edge',
        'voice:asrEnabled@asr=true',
        'voice:inputMode@asr=vad',
        'app:selfMemoryEnabled@memory=true',
        'app:memoryWorkspaceEnabled@memory=true',
        'app:memoryWorkspaceDreamingEnabled@memory=true',
        'app:selfReflectEnabled@self=true',
        'app:selfIdleExpressionEnabled@self=true',
        'app:eventsEnabled@script=true',
        'voice:proactiveEnabled@proactive=true',
        'app:selfInitiativeEnabled@proactive=true',
      ],
    });
  });

  it('offline-voice 冻结快照：切本地引擎并启用听说', () => {
    expect(snapshotPatch('offline-voice')).toEqual({
      version: 1,
      app: {},
      voice: {
        ttsEngine: 'sherpa_onnx',
        ttsModel: 'melo',
        ttsEnabled: true,
        asrEngine: 'sherpa_onnx',
        asrEnabled: true,
      },
      fields: [
        'voice:ttsEngine@tts=sherpa_onnx',
        'voice:ttsModel@tts=melo',
        'voice:ttsEnabled@tts=true',
        'voice:asrEngine@asr=sherpa_onnx',
        'voice:asrEnabled@asr=true',
      ],
    });
  });

  it('workbench 无字段 patch（只做应用标记）', () => {
    const patch = buildPackPatch('workbench');
    expect(patch.fields).toEqual([]);
    expect(patch.app).toEqual({});
    expect(patch.voice).toEqual({});
  });

  it('包版本号为正整数且包含能力存在', () => {
    for (const pack of CAPABILITY_PACKS) {
      expect(Number.isInteger(pack.version)).toBe(true);
      expect(pack.version).toBeGreaterThan(0);
      expect(pack.includes.length).toBeGreaterThan(0);
    }
  });
});

describe('v7.14 别名与升级判定', () => {
  it('别名链式解析且防环', () => {
    const aliases = {
      'voice:oldA': { domain: 'voice' as const, key: 'oldB' },
      'voice:oldB': { domain: 'voice' as const, key: 'ttsEngine' },
      'app:loopA': { domain: 'app' as const, key: 'loopB' },
      'app:loopB': { domain: 'app' as const, key: 'loopA' },
    };
    expect(resolveSettingBinding({ domain: 'voice', key: 'oldA' }, aliases)).toEqual({
      domain: 'voice',
      key: 'ttsEngine',
    });
    expect(resolveSettingBinding({ domain: 'app', key: 'loopA' }, aliases)).toEqual({
      domain: 'app',
      key: 'loopA',
    });
  });

  it('已应用记录落后清单版本时给出可选升级', () => {
    const state: CapabilityPacksState = {
      version: 1,
      applied: {
        'desktop-companion': {
          version: 0,
          appliedAt: 1,
          fields: [],
          values: {},
          overrides: [],
        },
        'offline-voice': {
          version: 1,
          appliedAt: 1,
          fields: [],
          values: {},
          overrides: [],
        },
      },
    };
    expect(isPackApplied(state, 'desktop-companion')).toBe(true);
    expect(isPackApplied(state, 'workbench')).toBe(false);
    expect(getPackUpgrades(state)).toEqual([
      { packId: 'desktop-companion', fromVersion: 0, toVersion: 1 },
    ]);
    expect(getPackUpgrades(emptyPacksState())).toEqual([]);
  });
});
