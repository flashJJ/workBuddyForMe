import { describe, expect, it, vi } from 'vitest';
import { createDatabase, type SettingsRepository } from '@wbfm/database';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import {
  patchVoiceSettings,
  readVoiceSettings,
  readVoiceSettingsFromDb,
  updateVoiceSettingsInDb,
} from '../voice-settings';

function repo(raw: unknown) {
  const values = new Map<string, unknown>([['voice', raw]]);
  return {
    getJson: vi.fn((key: string, fallback: unknown) => values.has(key) ? values.get(key) : fallback),
    setJson: vi.fn((key: string, value: unknown) => { values.set(key, value); }),
  } as unknown as SettingsRepository;
}

describe('voice observation settings read compatibility', () => {
  it('旧备份缺少 v7.9 字段时回落默认关闭和 300 秒', () => {
    const settings = readVoiceSettings(repo({ ttsEnabled: true }));
    expect(settings.petObservationEnabled).toBe(false);
    expect(settings.petObservationScreenshot).toBe(false);
    expect(settings.petCloudVision).toBe(false);
    expect(settings.petObservationIntervalSec).toBe(300);
  });

  it('损坏类型/越界间隔 fail closed，合法显式开启值保留', () => {
    const settings = readVoiceSettings(repo({
      petObservationEnabled: 'yes', petObservationScreenshot: 1,
      petCloudVision: null, petObservationIntervalSec: 5,
    }));
    expect(settings).toMatchObject({
      petObservationEnabled: false, petObservationScreenshot: false,
      petCloudVision: false, petObservationIntervalSec: 300,
    });
    const valid = readVoiceSettings(repo({
      petObservationEnabled: true, petObservationScreenshot: true,
      petCloudVision: false, petObservationIntervalSec: 120,
    }));
    expect(valid).toMatchObject({ petObservationEnabled: true,
      petObservationScreenshot: true, petCloudVision: false, petObservationIntervalSec: 120 });
  });

  it('局部更新保留旧设置和未提交观察字段', () => {
    const repository = repo({ ...DEFAULT_VOICE_SETTINGS, petObservationIntervalSec: 120 });
    const next = patchVoiceSettings(repository, { petObservationEnabled: true });
    expect(next.petObservationEnabled).toBe(true);
    expect(next.petObservationIntervalSec).toBe(120);
    expect(next.ttsEngine).toBe(DEFAULT_VOICE_SETTINGS.ttsEngine);
  });
});

describe('v7.8 漫游设置读取兼容与旧备份恢复（TR-6.1）', () => {
  it('旧备份缺少漫游字段时默认关闭、仅当前显示器、保守策略', () => {
    const settings = readVoiceSettings(repo({ ttsEnabled: true, petEnabled: true }));
    expect(settings.petRoamingEnabled).toBe(false);
    expect(settings.petRoamingScope).toBe('current-display');
    expect(settings.petRoamingPausePolicy).toBe('conservative');
  });

  it('损坏类型/未知枚举 fail closed，合法显式值保留', () => {
    const broken = readVoiceSettings(repo({
      petRoamingEnabled: 'true',
      petRoamingScope: 'all-displays',
      petRoamingPausePolicy: 'loose',
    }));
    expect(broken.petRoamingEnabled).toBe(false);
    expect(broken.petRoamingScope).toBe('current-display');
    expect(broken.petRoamingPausePolicy).toBe('conservative');

    const valid = readVoiceSettings(repo({
      petRoamingEnabled: true,
      petRoamingScope: 'current-display',
      petRoamingPausePolicy: 'standard',
    }));
    expect(valid.petRoamingEnabled).toBe(true);
    expect(valid.petRoamingScope).toBe('current-display');
    expect(valid.petRoamingPausePolicy).toBe('standard');
  });

  it('局部更新保留已开启漫游与暂停策略', () => {
    const repository = repo({
      ...DEFAULT_VOICE_SETTINGS,
      petRoamingEnabled: true,
      petRoamingPausePolicy: 'standard',
    });
    const next = patchVoiceSettings(repository, { petRoamingEnabled: false });
    expect(next.petRoamingEnabled).toBe(false);
    expect(next.petRoamingPausePolicy).toBe('standard');
    expect(next.petRoamingScope).toBe('current-display');
  });
});

describe('ARC-04 语音设置 DB 入口（自路由下沉）', () => {
  it('读取默认设置；局部更新落库后可读回，未提交字段保留默认', () => {
    const db = createDatabase(':memory:');
    try {
      const initial = readVoiceSettingsFromDb(db);
      expect(initial.ttsEngine).toBe(DEFAULT_VOICE_SETTINGS.ttsEngine);
      expect(initial.ttsSpeed).toBe(DEFAULT_VOICE_SETTINGS.ttsSpeed);

      const next = updateVoiceSettingsInDb(db, { ttsSpeed: 1.25 });
      expect(next.ttsSpeed).toBe(1.25);
      const reread = readVoiceSettingsFromDb(db);
      expect(reread.ttsSpeed).toBe(1.25);
      expect(reread.ttsEnabled).toBe(DEFAULT_VOICE_SETTINGS.ttsEnabled);
      expect(reread.petObservationIntervalSec).toBe(DEFAULT_VOICE_SETTINGS.petObservationIntervalSec);
    } finally {
      db.close();
    }
  });
});
