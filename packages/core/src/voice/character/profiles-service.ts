/**
 * v7.13：按角色声音参数卡服务（settings_kv 的 voice-profiles 键，无 schema 迁移）。
 * 负责读取/净化、单角色覆盖更新/恢复默认、以及 GET/PUT 视图组装。
 */
import { createSettingsRepository, type DatabaseInstance, type SettingsRepository } from '@wbfm/database';
import {
  BUILTIN_CHARACTER_VOICE_PRESETS,
  CHARACTER_VOICE_PROFILE_LIMITS,
  sanitizeCharacterVoiceProfile,
  sanitizeVoiceProfilesState,
  voiceProfileUpdateSchema,
  type CharacterVoiceProfile,
  type CharacterVoiceProfileInput,
  type VoiceProfilesState,
  type VoiceProfilesView,
  type VoiceSettings,
} from '@wbfm/shared/schemas';
import { readVoiceSettings } from '../voice-settings';

export const VOICE_PROFILES_KEY = 'voice-profiles';

/** 超过最多 64 条角色卡上限 */
export class VoiceProfileLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VoiceProfileLimitError';
  }
}

export function readVoiceProfilesState(repo: SettingsRepository): VoiceProfilesState {
  const raw = repo.getJson<unknown>(VOICE_PROFILES_KEY, {});
  return sanitizeVoiceProfilesState(raw);
}

export function readCharacterVoiceProfile(
  repo: SettingsRepository,
  avatarModelId: string | null | undefined,
): CharacterVoiceProfile | null {
  const key = avatarModelId?.trim();
  if (!key) return null;
  return readVoiceProfilesState(repo).profiles[key] ?? null;
}

export function updateCharacterVoiceProfile(
  repo: SettingsRepository,
  input: { avatarModelId: string; profile: CharacterVoiceProfileInput | null },
  now: number = Date.now(),
): VoiceProfilesState {
  const parsed = voiceProfileUpdateSchema.parse(input);
  const current = readVoiceProfilesState(repo);
  const profiles = { ...current.profiles };
  const existing = profiles[parsed.avatarModelId];
  if (parsed.profile === null) {
    delete profiles[parsed.avatarModelId];
  } else {
    const cleaned = sanitizeCharacterVoiceProfile(parsed.profile);
    if (!cleaned) {
      delete profiles[parsed.avatarModelId];
    } else {
      if (!existing && Object.keys(profiles).length >= CHARACTER_VOICE_PROFILE_LIMITS.maxProfiles) {
        throw new VoiceProfileLimitError(
          `最多保存 ${CHARACTER_VOICE_PROFILE_LIMITS.maxProfiles} 个角色声音卡`,
        );
      }
      profiles[parsed.avatarModelId] = { ...cleaned, updatedAt: now };
    }
  }
  const next: VoiceProfilesState = { version: 1, profiles };
  repo.setJson(VOICE_PROFILES_KEY, next);
  return next;
}

export function buildVoiceProfilesView(
  repo: SettingsRepository,
  settings: VoiceSettings,
): VoiceProfilesView {
  const state = readVoiceProfilesState(repo);
  return {
    presets: BUILTIN_CHARACTER_VOICE_PRESETS,
    profiles: state.profiles,
    appDefaults: {
      ttsEngine: settings.ttsEngine,
      ttsModel: settings.ttsModel,
      ttsSpeed: settings.ttsSpeed,
      ttsSpeakerId: settings.ttsSpeakerId,
      edgeVoice: settings.edgeVoice,
      tencentVoiceType: settings.tencentVoiceType,
    },
  };
}

/**
 * v7.70 ARC-01：删除 VRM 后清理以 `vrm:<fileRef>` 键控的角色声音卡，
 * 避免孤儿条目继续占用 64 条上限。返回是否真的删除了条目。
 */
export function purgeCharacterVoiceProfile(
  repo: SettingsRepository,
  avatarModelId: string,
): boolean {
  const state = readVoiceProfilesState(repo);
  if (!(avatarModelId in state.profiles)) return false;
  const profiles = { ...state.profiles };
  delete profiles[avatarModelId];
  repo.setJson(VOICE_PROFILES_KEY, { version: 1, profiles });
  return true;
}

/**
 * v7.70 ARC-04：角色声音卡读写的 DB 入口（路由不再直接创建 SettingsRepository）。
 * 视图口径与原路由一致：预设 + 已保存覆盖 + 应用级默认值。
 */
export function readVoiceProfilesFromDb(db: DatabaseInstance): VoiceProfilesView {
  const repo = createSettingsRepository(db);
  return buildVoiceProfilesView(repo, readVoiceSettings(repo));
}

export function updateVoiceProfileInDb(
  db: DatabaseInstance,
  input: { avatarModelId: string; profile: CharacterVoiceProfileInput | null },
): VoiceProfilesView {
  const repo = createSettingsRepository(db);
  updateCharacterVoiceProfile(repo, input);
  return buildVoiceProfilesView(repo, readVoiceSettings(repo));
}
