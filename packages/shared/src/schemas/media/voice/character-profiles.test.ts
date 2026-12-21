import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CHARACTER_VOICE_PRESETS,
  CHARACTER_VOICE_PROFILE_LIMITS,
  getBuiltinCharacterVoicePreset,
  resolveCharacterVoice,
  sanitizeCharacterVoiceProfile,
  sanitizeVoiceProfilesState,
  voiceProfileUpdateSchema,
} from './character-profiles';

const APP = { ttsSpeed: 1, edgeVoice: 'zh-CN-XiaoxiaoNeural', tencentVoiceType: 101001 };

describe('v7.13 按角色声音参数卡', () => {
  it('内置 8 个角色预设（3 VRM + 5 Live2D），声线来自既有绑定', () => {
    expect(BUILTIN_CHARACTER_VOICE_PRESETS).toHaveLength(8);
    expect(getBuiltinCharacterVoicePreset('haru')).toMatchObject({ speakerSid: 3 });
    expect(getBuiltinCharacterVoicePreset('mark')).toMatchObject({
      speakerSid: 58,
      edgeVoice: 'zh-CN-YunxiNeural',
    });
    expect(getBuiltinCharacterVoicePreset('vrm:builtin:xuetuan')).toMatchObject({ speakerSid: 18 });
    expect(getBuiltinCharacterVoicePreset('vrm:builtin:rankaluli')).toMatchObject({ speakerSid: 32 });
    expect(getBuiltinCharacterVoicePreset('vrm:builtin:feibi')).toMatchObject({ speakerSid: 3 });
    expect(getBuiltinCharacterVoicePreset('vrm:imported.vrm')).toBeNull();
  });

  it('净化：逐字段丢弃非法值；无声音字段返回 null', () => {
    expect(sanitizeCharacterVoiceProfile({ speakerSid: 103, speed: 9, edgeVoice: '  ' })).toBeNull();
    expect(
      sanitizeCharacterVoiceProfile({
        speakerSid: 18,
        speed: 1.25,
        edgeVoice: 'zh-CN-XiaoyiNeural',
        tencentVoiceType: 101002,
        unknown: true,
      }),
    ).toEqual({
      speakerSid: 18,
      speed: 1.25,
      edgeVoice: 'zh-CN-XiaoyiNeural',
      tencentVoiceType: 101002,
    });
    const state = sanitizeVoiceProfilesState({
      version: 1,
      profiles: {
        mark: { speakerSid: 58, speed: 1.2 },
        bad: { speed: 99 },
      },
    });
    expect(state.profiles).toEqual({ mark: { speakerSid: 58, speed: 1.2 } });
    expect(sanitizeVoiceProfilesState(null)).toEqual({ version: 1, profiles: {} });
  });

  it('整份状态最多保留 64 条角色卡', () => {
    const profiles: Record<string, { speakerSid: number }> = {};
    for (let i = 0; i < CHARACTER_VOICE_PROFILE_LIMITS.maxProfiles + 5; i += 1) {
      profiles[`role-${i}`] = { speakerSid: i % 103 };
    }
    const state = sanitizeVoiceProfilesState({ version: 1, profiles });
    expect(Object.keys(state.profiles)).toHaveLength(CHARACTER_VOICE_PROFILE_LIMITS.maxProfiles);
  });

  it('解析优先级：角色卡 > 内置预设 > 导入 voice_sid > 应用默认', () => {
    // 角色卡覆盖预设
    expect(
      resolveCharacterVoice({
        settings: APP,
        avatarModelId: 'mark',
        profile: { speakerSid: 18, speed: 1.4 },
      }),
    ).toMatchObject({
      speakerSid: 18,
      edgeVoice: 'zh-CN-YunxiNeural',
      tencentVoiceType: 101001,
      speed: 1.4,
    });
    // 无卡：内置预设；导入 VRM 用旧 voice_sid；未知/空回落应用默认
    expect(resolveCharacterVoice({ settings: APP, avatarModelId: 'haru' })).toMatchObject({
      speakerSid: 3,
      edgeVoice: 'zh-CN-XiaoxiaoNeural',
      speed: 1,
    });
    expect(
      resolveCharacterVoice({
        settings: { ...APP, ttsSpeed: 1.2 },
        avatarModelId: 'vrm:imported.vrm',
        override: { speakerSid: 58 },
        profile: { edgeVoice: 'zh-CN-YunyangNeural' },
      }),
    ).toMatchObject({ speakerSid: 58, edgeVoice: 'zh-CN-YunyangNeural', speed: 1.2 });
    expect(resolveCharacterVoice({ settings: APP, avatarModelId: null })).toMatchObject({
      speakerSid: 3,
      speed: 1,
    });
  });

  it('PUT 输入校验：拒绝未知字段与越界值，null 用于恢复默认', () => {
    expect(
      voiceProfileUpdateSchema.safeParse({ avatarModelId: 'makr', profile: { speed: 1.2 } }).success,
    ).toBe(true);
    expect(
      voiceProfileUpdateSchema.safeParse({ avatarModelId: 'mark', profile: { speed: 3 } }).success,
    ).toBe(false);
    expect(
      voiceProfileUpdateSchema.safeParse({ avatarModelId: 'mark', profile: { speakerSid: 103 } }).success,
    ).toBe(false);
    expect(
      voiceProfileUpdateSchema.safeParse({ avatarModelId: 'mark', profile: { unknown: 1 } }).success,
    ).toBe(false);
    expect(
      voiceProfileUpdateSchema.safeParse({ avatarModelId: 'mark', profile: null }).success,
    ).toBe(true);
  });
});
