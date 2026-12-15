import { describe, expect, it, vi } from 'vitest';
import type { SettingsRepository } from '@wbfm/database';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import { patchVoiceSettings, readVoiceSettings } from '../voice-settings';

function repo(raw: unknown) {
  const values = new Map<string, unknown>([['voice', raw]]);
  return {
    getJson: vi.fn((key: string, fallback: unknown) => values.has(key) ? values.get(key) : fallback),
    setJson: vi.fn((key: string, value: unknown) => { values.set(key, value); }),
  } as unknown as SettingsRepository;
}

describe('voice observation settings read compatibility', () => {
  it('旧备份缺少 v7.9 字段时回落默认关闭和 60 秒', () => {
    const settings = readVoiceSettings(repo({ ttsEnabled: true }));
    expect(settings.petObservationEnabled).toBe(false);
    expect(settings.petObservationScreenshot).toBe(false);
    expect(settings.petCloudVision).toBe(false);
    expect(settings.petObservationIntervalSec).toBe(60);
  });

  it('损坏类型/越界间隔 fail closed，合法显式开启值保留', () => {
    const settings = readVoiceSettings(repo({
      petObservationEnabled: 'yes', petObservationScreenshot: 1,
      petCloudVision: null, petObservationIntervalSec: 5,
    }));
    expect(settings).toMatchObject({
      petObservationEnabled: false, petObservationScreenshot: false,
      petCloudVision: false, petObservationIntervalSec: 60,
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
