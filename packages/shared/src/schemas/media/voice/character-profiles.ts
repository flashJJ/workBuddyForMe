/** v7.13：角色声音解析唯一入口（schema 与净化见 ./character-profiles-schema）。 */
import { resolveAvatarVoice, type AvatarVoiceOverride } from './profiles';
import {
  getBuiltinCharacterVoicePreset,
  validSid,
  validSpeed,
  validTencentVoiceType,
  type BuiltinCharacterVoicePreset,
  type CharacterVoiceProfile,
} from './character-profiles-schema';
export {
  BUILTIN_CHARACTER_VOICE_PRESETS,
  CHARACTER_VOICE_PROFILE_LIMITS,
  characterVoiceProfileInputSchema,
  characterVoiceProfileSchema,
  getBuiltinCharacterVoicePreset,
  sanitizeCharacterVoiceProfile,
  sanitizeVoiceProfilesState,
  voiceProfileUpdateSchema,
  voiceProfilesStateSchema,
} from './character-profiles-schema';
export type {
  BuiltinCharacterVoicePreset,
  CharacterVoiceProfile,
  CharacterVoiceProfileInput,
  VoiceProfileUpdate,
  VoiceProfilesState,
} from './character-profiles-schema';

export interface CharacterVoiceAppDefaults {
  ttsSpeed: number;
  edgeVoice: string;
  tencentVoiceType: number;
}

export interface ResolveCharacterVoiceInput {
  settings: CharacterVoiceAppDefaults;
  avatarModelId?: string | null;
  /** 导入 VRM 的旧 voice_sid 绑定（从 vrm_avatars 读取） */
  override?: AvatarVoiceOverride;
  profile?: CharacterVoiceProfile | null;
}

export interface ResolvedCharacterVoice {
  avatarModelId: string;
  speakerSid: number;
  edgeVoice: string;
  tencentVoiceType: number;
  speed: number;
}

/**
 * 角色声音解析唯一入口（v7.13 优先级）：
 * 角色卡字段 > 内置角色预设 > 导入 VRM voice_sid（由 override 传入）> 既有内置声线/默认回落；
 * 应用级设置提供默认语速、Edge/Tencent 音色与最终回落。
 */
export function resolveCharacterVoice(input: ResolveCharacterVoiceInput): ResolvedCharacterVoice {
  const key = input.avatarModelId?.trim() ?? '';
  const preset = getBuiltinCharacterVoicePreset(key);
  const base = resolveAvatarVoice(key || null, input.override);
  const profile = input.profile ?? null;
  const speakerSid =
    validSid(profile?.speakerSid)
      ? profile.speakerSid
      : preset?.speakerSid ?? base.sid;
  const edgeVoice =
    typeof profile?.edgeVoice === 'string' && profile.edgeVoice.trim().length > 0
      ? profile.edgeVoice.trim()
      : preset?.edgeVoice ?? input.settings.edgeVoice;
  const tencentVoiceType =
    validTencentVoiceType(profile?.tencentVoiceType)
      ? profile.tencentVoiceType
      : preset?.tencentVoiceType ?? input.settings.tencentVoiceType;
  const speed = validSpeed(profile?.speed) ? profile.speed : input.settings.ttsSpeed;
  return { avatarModelId: key, speakerSid, edgeVoice, tencentVoiceType, speed };
}

export interface VoiceProfilesAppDefaults {
  ttsEngine: 'sherpa_onnx' | 'tencent' | 'edge' | 'none';
  ttsModel: 'melo' | 'kokoro' | 'matcha';
  ttsSpeed: number;
  ttsSpeakerId: number;
  edgeVoice: string;
  tencentVoiceType: number;
}

/** GET/PUT /api/voice/profiles 的返回视图 */
export interface VoiceProfilesView {
  presets: readonly BuiltinCharacterVoicePreset[];
  profiles: Record<string, CharacterVoiceProfile>;
  appDefaults: VoiceProfilesAppDefaults;
}
