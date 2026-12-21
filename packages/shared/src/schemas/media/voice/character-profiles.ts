/**
 * v7.13：按角色声音参数卡（应用级 + 角色级分层）。
 *
 * - 应用级（现有 voice 设置）：引擎/模型/线程/ASR/下载与默认回落；
 * - 角色级（本文件）：按 avatarModelId 键控的可编辑声线/语速卡；
 * - 内置 8 个角色提供预设（3 内置 VRM + 5 Live2D），导入 VRM 继续兼容旧 voice_sid 列。
 * 本文件只做纯计算与校验，不读数据库。
 */
import { z } from 'zod';
import { BUILTIN_VRM_MODELS } from '../../../constants/vrm';
import {
  AVATAR_TTS_VOICES,
  BUILTIN_VRM_TTS_VOICES,
  SUPPORTED_AVATAR_MODEL_IDS,
  resolveAvatarVoice,
  type AvatarVoiceOverride,
} from './profiles';

export const CHARACTER_VOICE_PROFILE_LIMITS = {
  maxProfiles: 64,
  speakerSidMin: 0,
  speakerSidMax: 102,
  speedMin: 0.5,
  speedMax: 2,
  edgeVoiceMax: 128,
  tencentVoiceTypeMax: 10_000_000,
  labelMax: 40,
  avatarModelIdMax: 128,
} as const;

const L = CHARACTER_VOICE_PROFILE_LIMITS;
const sidField = z.number().int().min(L.speakerSidMin).max(L.speakerSidMax).nullable().optional();
const edgeField = z.string().trim().min(1).max(L.edgeVoiceMax).nullable().optional();
const tencentField = z.number().int().min(0).max(L.tencentVoiceTypeMax).nullable().optional();
const speedField = z.number().min(L.speedMin).max(L.speedMax).nullable().optional();

/** 单个角色声音卡（持久化在 settings_kv 的 voice-profiles，未知字段丢弃） */
export const characterVoiceProfileSchema = z
  .object({
    speakerSid: sidField,
    edgeVoice: edgeField,
    tencentVoiceType: tencentField,
    speed: speedField,
    /** 只读展示名（≤40；不参与内置名回写） */
    label: z.string().trim().min(1).max(L.labelMax).optional(),
    updatedAt: z.number().int().nonnegative().optional(),
  })
  .strict();
export type CharacterVoiceProfile = z.infer<typeof characterVoiceProfileSchema>;

/** PUT /api/voice/profiles 的单角色输入（null 字段=清除覆盖，回落预设/应用默认） */
export const characterVoiceProfileInputSchema = z
  .object({
    speakerSid: sidField,
    edgeVoice: edgeField,
    tencentVoiceType: tencentField,
    speed: speedField,
  })
  .strict();
export type CharacterVoiceProfileInput = z.infer<typeof characterVoiceProfileInputSchema>;

export const voiceProfilesStateSchema = z
  .object({
    version: z.literal(1),
    profiles: z.record(
      z.string().trim().min(1).max(CHARACTER_VOICE_PROFILE_LIMITS.avatarModelIdMax),
      characterVoiceProfileSchema,
    ),
  })
  .strict();
export type VoiceProfilesState = z.infer<typeof voiceProfilesStateSchema>;

export const voiceProfileUpdateSchema = z
  .object({
    avatarModelId: z.string().trim().min(1).max(CHARACTER_VOICE_PROFILE_LIMITS.avatarModelIdMax),
    /** null=恢复内置预设（清除自定义卡） */
    profile: characterVoiceProfileInputSchema.nullable(),
  })
  .strict();
export type VoiceProfileUpdate = z.infer<typeof voiceProfileUpdateSchema>;

export interface BuiltinCharacterVoicePreset {
  avatarModelId: string;
  speakerSid: number;
  /** Edge 在线朗读默认音色（按角色性别给出建议） */
  edgeVoice: string;
  /** 腾讯云音色；null=继承应用级 tencentVoiceType */
  tencentVoiceType: number | null;
}

const EDGE_FEMALE = 'zh-CN-XiaoyiNeural';
const EDGE_FEMALE_SOFT = 'zh-CN-XiaoxiaoNeural';
const EDGE_MALE = 'zh-CN-YunxiNeural';
const EDGE_MALE_BRIGHT = 'zh-CN-YunyangNeural';

/**
 * 8 个内置角色预设卡（Live2D 5 套 + 内置 VRM 3 套）。
 * 声线 sid 取自既有 AVATAR_TTS_VOICES / BUILTIN_VRM_TTS_VOICES，避免两处漂移。
 */
export const BUILTIN_CHARACTER_VOICE_PRESETS: readonly BuiltinCharacterVoicePreset[] = [
  ...SUPPORTED_AVATAR_MODEL_IDS.map((id): BuiltinCharacterVoicePreset => {
    const sid = AVATAR_TTS_VOICES[id].sid;
    const edgeVoice =
      id === 'haru' ? EDGE_FEMALE_SOFT
        : id === 'hiyori' || id === 'mao' ? EDGE_FEMALE
          : id === 'mark' ? EDGE_MALE
            : EDGE_MALE_BRIGHT;
    return { avatarModelId: id, speakerSid: sid, edgeVoice, tencentVoiceType: null };
  }),
  ...BUILTIN_VRM_MODELS.map((model): BuiltinCharacterVoicePreset => {
    const voice = BUILTIN_VRM_TTS_VOICES[model.fileRef];
    const sid = voice?.sid ?? AVATAR_TTS_VOICES.haru.sid;
    const isMale = voice?.gender === 'male';
    const fileRef = model.fileRef;
    return {
      avatarModelId: model.modelId,
      speakerSid: sid,
      edgeVoice: isMale ? EDGE_MALE : fileRef === 'builtin:feibi' ? EDGE_FEMALE_SOFT : EDGE_FEMALE,
      tencentVoiceType: null,
    };
  }),
];

const PRESET_BY_ID = new Map(BUILTIN_CHARACTER_VOICE_PRESETS.map((preset) => [preset.avatarModelId, preset]));

export function getBuiltinCharacterVoicePreset(
  avatarModelId: string | null | undefined,
): BuiltinCharacterVoicePreset | null {
  const key = avatarModelId?.trim();
  return key ? PRESET_BY_ID.get(key) ?? null : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validSid(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= CHARACTER_VOICE_PROFILE_LIMITS.speakerSidMin &&
    value <= CHARACTER_VOICE_PROFILE_LIMITS.speakerSidMax
  );
}

function validSpeed(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= CHARACTER_VOICE_PROFILE_LIMITS.speedMin &&
    value <= CHARACTER_VOICE_PROFILE_LIMITS.speedMax
  );
}

function validTencentVoiceType(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= CHARACTER_VOICE_PROFILE_LIMITS.tencentVoiceTypeMax
  );
}

/**  tolerant 净化：逐字段丢弃非法/空值；没有任何声音字段时返回 null（等于清除覆盖） */
export function sanitizeCharacterVoiceProfile(raw: unknown): CharacterVoiceProfile | null {
  if (!isRecord(raw)) return null;
  const out: CharacterVoiceProfile = {};
  if (validSid(raw.speakerSid)) out.speakerSid = raw.speakerSid;
  if (typeof raw.edgeVoice === 'string') {
    const edgeVoice = raw.edgeVoice.trim();
    if (edgeVoice.length > 0 && edgeVoice.length <= CHARACTER_VOICE_PROFILE_LIMITS.edgeVoiceMax) {
      out.edgeVoice = edgeVoice;
    }
  }
  if (validTencentVoiceType(raw.tencentVoiceType)) out.tencentVoiceType = raw.tencentVoiceType;
  if (validSpeed(raw.speed)) out.speed = raw.speed;
  if (typeof raw.label === 'string') {
    const label = raw.label.trim();
    if (label.length > 0 && label.length <= CHARACTER_VOICE_PROFILE_LIMITS.labelMax) out.label = label;
  }
  if (
    typeof raw.updatedAt === 'number' &&
    Number.isInteger(raw.updatedAt) &&
    raw.updatedAt >= 0
  ) {
    out.updatedAt = raw.updatedAt;
  }
  const hasVoiceField =
    out.speakerSid !== undefined ||
    out.edgeVoice !== undefined ||
    out.tencentVoiceType !== undefined ||
    out.speed !== undefined;
  if (!hasVoiceField) return null;
  return out;
}

/** 净化 settings_kv 中的整份状态：未知键/非法值丢弃，最多 64 条 */
export function sanitizeVoiceProfilesState(raw: unknown): VoiceProfilesState {
  if (!isRecord(raw) || !isRecord(raw.profiles)) return { version: 1, profiles: {} };
  const profiles: Record<string, CharacterVoiceProfile> = {};
  for (const [rawKey, value] of Object.entries(raw.profiles)) {
    if (Object.keys(profiles).length >= CHARACTER_VOICE_PROFILE_LIMITS.maxProfiles) break;
    const avatarModelId = rawKey.trim();
    if (
      avatarModelId.length === 0 ||
      avatarModelId.length > CHARACTER_VOICE_PROFILE_LIMITS.avatarModelIdMax
    ) {
      continue;
    }
    const profile = sanitizeCharacterVoiceProfile(value);
    if (profile) profiles[avatarModelId] = profile;
  }
  return { version: 1, profiles };
}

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
