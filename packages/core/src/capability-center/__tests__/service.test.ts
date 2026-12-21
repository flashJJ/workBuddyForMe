import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { readVoiceSettings, patchVoiceSettings } from '../../voice/voice-settings';
import { createCapabilityCenterService } from '../service';
import { readPacksState } from '../packs-store';

describe('v7.14 能力中心服务：傻瓜包应用/幂等/覆盖保护/升级', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let deps: ServiceDeps;
  let settingsRepo: ReturnType<typeof createSettingsRepository>;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-cap-center-'));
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

  it('首次应用陪伴包：写入目标字段并记录版本；重复应用幂等', async () => {
    let clock = 1000;
    const service = createCapabilityCenterService(deps, {
      now: () => clock++,
      voiceSignals: () => ({ localTtsReady: false, localAsrReady: false, onlineTtsReady: false }),
    });
    const first = service.applyPack({ packId: 'desktop-companion' });
    expect(first.version).toBe(1);
    expect(first.skippedFields).toEqual([]);
    expect(first.appliedFields).toContain('voice:petEnabled');
    expect(first.appliedFields).toContain('voice:ttsEnabled');
    // 默认已为 true 的字段不重复写，只记录在 unchanged
    expect(first.unchangedFields).toContain('app:selfMemoryEnabled');

    const settings = createSettingsService(deps).get();
    expect(settings.selfMemoryEnabled).toBe(true);
    expect(settings.selfInitiativeEnabled).toBe(true);
    const voice = readVoiceSettings(settingsRepo);
    expect(voice.petEnabled).toBe(true);
    expect(voice.avatarEnabled).toBe(true);
    expect(voice.ttsEnabled).toBe(true);
    expect(voice.ttsEngine).toBe('edge');
    expect(voice.inputMode).toBe('vad');

    const state = readPacksState(settingsRepo);
    expect(state.applied['desktop-companion']?.version).toBe(1);
    expect(state.applied['desktop-companion']?.fields.length).toBeGreaterThan(0);

    // 第二次应用：用户未改动 → 全部 unchanged，状态/时间戳不变
    const appliedAt = state.applied['desktop-companion']!.appliedAt;
    const second = service.applyPack({ packId: 'desktop-companion' });
    expect(second.changed).toBe(false);
    expect(second.appliedFields).toEqual([]);
    expect(readPacksState(settingsRepo).applied['desktop-companion']?.appliedAt).toBe(appliedAt);
  });

  it('用户覆盖保护：手工关闭桌宠后再次应用不覆盖，force 才重新写入', async () => {
    const service = createCapabilityCenterService(deps, {
      voiceSignals: () => ({ localTtsReady: false, localAsrReady: false, onlineTtsReady: false }),
    });
    service.applyPack({ packId: 'desktop-companion' });
    patchVoiceSettings(settingsRepo, { petEnabled: false });

    const second = service.applyPack({ packId: 'desktop-companion' });
    expect(second.skippedFields).toContain('voice:petEnabled');
    expect(second.appliedFields).not.toContain('voice:petEnabled');
    expect(readVoiceSettings(settingsRepo).petEnabled).toBe(false);
    expect(readPacksState(settingsRepo).applied['desktop-companion']?.overrides).toContain(
      'voice:petEnabled',
    );

    const forced = service.applyPack({ packId: 'desktop-companion', force: true });
    expect(forced.appliedFields).toContain('voice:petEnabled');
    expect(readVoiceSettings(settingsRepo).petEnabled).toBe(true);
  });

  it('旧版本升级：只补新增/变化字段，用户已自定义的新字段不被覆盖', async () => {
    const service = createCapabilityCenterService(deps, {
      voiceSignals: () => ({ localTtsReady: false, localAsrReady: false, onlineTtsReady: false }),
    });
    // 模拟旧版陪伴包：只管理过 petEnabled，用户后来把 ttsEngine 手工改成非默认自定义值
    settingsRepo.setJson('capability-packs', {
      version: 1,
      applied: {
        'desktop-companion': {
          version: 0,
          appliedAt: 10,
          fields: ['voice:petEnabled'],
          values: { 'voice:petEnabled': true },
          overrides: [],
        },
      },
    });
    patchVoiceSettings(settingsRepo, { petEnabled: true, ttsEngine: 'sherpa_onnx' });

    const result = service.applyPack({ packId: 'desktop-companion' });
    expect(result.version).toBe(1);
    // 新增字段 ttsEngine 因用户当前值非空/非关闭而被视为自定义，跳过
    expect(result.skippedFields).toContain('voice:ttsEngine');
    expect(readVoiceSettings(settingsRepo).ttsEngine).toBe('sherpa_onnx');
    // 其余新增字段按 fill-missing 补齐（已为默认 true 的不必重写）
    expect(result.appliedFields).toContain('voice:ttsEnabled');
    expect(result.unchangedFields).toContain('app:selfMemoryEnabled');
    expect(readPacksState(settingsRepo).applied['desktop-companion']?.version).toBe(1);
    expect(readPacksState(settingsRepo).applied['desktop-companion']?.values['voice:ttsEnabled']).toBe(true);
  });

  it('离线语音包与工作台包：切换本地引擎 / 仅写应用标记', () => {
    const service = createCapabilityCenterService(deps);
    const offline = service.applyPack({ packId: 'offline-voice' });
    expect(offline.appliedFields).toEqual(
      expect.arrayContaining(['voice:ttsEnabled', 'voice:asrEnabled']),
    );
    expect(offline.unchangedFields).toEqual(
      expect.arrayContaining(['voice:ttsEngine', 'voice:ttsModel', 'voice:asrEngine']),
    );
    const voice = readVoiceSettings(settingsRepo);
    expect(voice.ttsEngine).toBe('sherpa_onnx');
    expect(voice.ttsModel).toBe('melo');

    const workbench = service.applyPack({ packId: 'workbench' });
    expect(workbench.changed).toBe(true);
    expect(workbench.appliedFields).toEqual([]);
    expect(readPacksState(settingsRepo).applied.workbench?.version).toBe(1);
    expect(service.applyPack({ packId: 'workbench' }).changed).toBe(false);
  });

  it('未知包名 422；就绪接口返回升级提示与包清单', async () => {
    const service = createCapabilityCenterService(deps, {
      voiceSignals: () => ({ localTtsReady: true, localAsrReady: false, onlineTtsReady: true }),
    });
    expect(() => service.applyPack({ packId: 'not-a-pack' })).toThrow();
    const readiness = await service.getReadiness();
    expect(readiness.manifestVersion).toBe(1);
    expect(readiness.packs.map((pack) => pack.id)).toEqual([
      'desktop-companion',
      'offline-voice',
      'workbench',
    ]);
    expect(readiness.pendingUpgrades).toEqual([]);
  });
});
