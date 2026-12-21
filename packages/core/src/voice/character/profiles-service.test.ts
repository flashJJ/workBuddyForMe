import { describe, expect, it } from 'vitest';
import type { SettingsRepository } from '@wbfm/database';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import {
  VOICE_PROFILES_KEY,
  VoiceProfileLimitError,
  buildVoiceProfilesView,
  readCharacterVoiceProfile,
  readVoiceProfilesState,
  updateCharacterVoiceProfile,
} from './profiles-service';

function makeRepo(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial));
  const repo = {
    getJson: (key: string, fallback: unknown) =>
      store.has(key) ? store.get(key) : fallback,
    setJson: (key: string, value: unknown) => {
      store.set(key, value);
    },
  } as unknown as SettingsRepository;
  return { repo, store };
}

describe('v7.13 角色声音卡服务', () => {
  it('缺省为空状态；写入单角色覆盖后持久化并带 updatedAt；null 恢复默认', () => {
    const { repo, store } = makeRepo();
    expect(readVoiceProfilesState(repo)).toEqual({ version: 1, profiles: {} });

    updateCharacterVoiceProfile(repo, { avatarModelId: ' mark ', profile: { speakerSid: 18, speed: 1.2 } }, 100);
    expect(readCharacterVoiceProfile(repo, 'mark')).toEqual({
      speakerSid: 18,
      speed: 1.2,
      updatedAt: 100,
    });
    expect((store.get(VOICE_PROFILES_KEY) as { profiles: Record<string, unknown> }).profiles.mark).toMatchObject({
      speakerSid: 18,
      speed: 1.2,
    });

    updateCharacterVoiceProfile(repo, { avatarModelId: 'mark', profile: null }, 200);
    expect(readCharacterVoiceProfile(repo, 'mark')).toBeNull();
  });

  it('损坏/非法存储值逐字段净化，不抛异常', () => {
    const { repo } = makeRepo({
      [VOICE_PROFILES_KEY]: {
        version: 1,
        profiles: {
          mark: { speakerSid: 999, speed: 9, edgeVoice: 'zh-CN-YunxiNeural' },
          broken: 'not-an-object',
        },
      },
    });
    expect(readVoiceProfilesState(repo)).toEqual({
      version: 1,
      profiles: { mark: { edgeVoice: 'zh-CN-YunxiNeural' } },
    });
  });

  it('超过 64 条上限时拒绝新增；更新已有卡仍允许', () => {
    const profiles: Record<string, { speakerSid: number }> = {};
    for (let i = 0; i < 64; i += 1) profiles[`role-${i}`] = { speakerSid: i };
    const { repo } = makeRepo({ [VOICE_PROFILES_KEY]: { version: 1, profiles } });
    expect(() =>
      updateCharacterVoiceProfile(repo, { avatarModelId: 'role-new', profile: { speed: 1.1 } }),
    ).toThrow(VoiceProfileLimitError);
    expect(() =>
      updateCharacterVoiceProfile(repo, { avatarModelId: 'role-0', profile: { speed: 1.1 } }),
    ).not.toThrow();
  });

  it('视图返回 8 个预设、已保存覆盖与应用级默认', () => {
    const { repo } = makeRepo({
      [VOICE_PROFILES_KEY]: { version: 1, profiles: { hiyori: { speakerSid: 58, updatedAt: 1 } } },
    });
    const view = buildVoiceProfilesView(repo, DEFAULT_VOICE_SETTINGS);
    expect(view.presets).toHaveLength(8);
    expect(view.profiles.hiyori).toMatchObject({ speakerSid: 58 });
    expect(view.appDefaults).toMatchObject({
      ttsEngine: DEFAULT_VOICE_SETTINGS.ttsEngine,
      ttsModel: DEFAULT_VOICE_SETTINGS.ttsModel,
      ttsSpeed: DEFAULT_VOICE_SETTINGS.ttsSpeed,
      ttsSpeakerId: DEFAULT_VOICE_SETTINGS.ttsSpeakerId,
      edgeVoice: DEFAULT_VOICE_SETTINGS.edgeVoice,
      tencentVoiceType: DEFAULT_VOICE_SETTINGS.tencentVoiceType,
    });
  });
});
