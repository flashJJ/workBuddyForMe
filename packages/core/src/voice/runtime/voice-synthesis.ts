/** 语音运行时合成管线（从 voice-runtime.ts 外提，守 260 行预警） */
import {
  VoiceEngineError,
  type TtsChunkSink,
  type TtsEngine,
  type TtsSynthOptions,
} from '@wbfm/voice';
import type { DatabaseInstance, SettingsRepository } from '@wbfm/database';
import {
  resolveCharacterVoice,
  type VoiceSettings,
} from '@wbfm/shared/schemas';
import { readVrmVoiceOverride } from '../voice-avatar-override';
import { readCharacterVoiceProfile } from '../character';
import { trySynthesizeOnline } from '../cloud/online-synthesis';
import { synthesisCacheKey, type SynthesisCache } from '../synthesis-cache';
import type { VoiceCloudTts } from '../cloud/voice-cloud-tts';
import { requireAudio, type SynthResult } from '../voice-runtime-types';
import { synthesizeLocalWithEdgeFallback } from './local-synthesis';
import { markVoiceHeard } from './voice-milestone';

export interface RuntimeSynthesisHost {
  db: DatabaseInstance;
  settingsRepo: SettingsRepository;
  getSettings: () => VoiceSettings;
  cloud: VoiceCloudTts;
  cache: SynthesisCache;
  getSpec: (model?: VoiceSettings['ttsModel']) => { id: string; engine?: string };
  ensureLocal: () => Promise<TtsEngine>;
}

export async function synthesizeRuntimeText(
  host: RuntimeSynthesisHost,
  input: {
    text: string;
    speakerId?: number;
    speed?: number;
    sink?: TtsChunkSink;
    signal?: AbortSignal;
    avatarModelId?: string;
  },
): Promise<SynthResult> {
  const { text, speakerId, speed, sink, signal, avatarModelId } = input;
  if (signal?.aborted) throw new VoiceEngineError('tts', '合成已取消');
  const settings = host.getSettings();
  if (settings.ttsEngine === 'none') {
    throw new VoiceEngineError('tts', '朗读已关闭', '在语音设置中开启朗读或选择本地引擎');
  }
  // v7.13：按目标角色解析声音卡（角色卡 > 内置预设 > 导入 voice_sid > 应用默认）
  const targetAvatar = avatarModelId ?? settings.avatarModelId;
  const selected = resolveCharacterVoice({
    settings,
    avatarModelId: targetAvatar,
    override: readVrmVoiceOverride(host.db, targetAvatar),
    profile: readCharacterVoiceProfile(host.settingsRepo, targetAvatar),
  });
  const synthSpeed = speed ?? selected.speed;
  // 在线引擎优先：逐句 HTTPS 合成，失败自动回退本地（离线兜底）
  const onlineResult = await trySynthesizeOnline({
    cloud: host.cloud,
    settings,
    selected,
    text,
    synthSpeed,
    sink,
    signal,
  });
  if (onlineResult) {
    markVoiceHeard(host.db);
    return onlineResult;
  }
  const spec = host.getSpec(settings.ttsModel);
  // 单声模型（Melo/Matcha）固定 sid=0；Kokoro 按角色卡/预设/绑定
  const sid =
    spec.engine === 'melo' || spec.engine === 'matcha'
      ? 0
      : speakerId ?? selected.speakerSid;
  // 短句优先命中缓存：与引擎加载无关，试听/问候/剧场重复句可零合成返回
  const cacheKey = synthesisCacheKey(spec.id, sid, synthSpeed, text);
  const cached = host.cache.get(cacheKey);
  if (cached) {
    requireAudio(cached);
    sink?.(cached);
    markVoiceHeard(host.db);
    return cached;
  }
  const synthOpts: TtsSynthOptions = {
    speakerId: sid,
    speed: synthSpeed,
    ...(signal ? { signal } : {}),
  };
  const result = await synthesizeLocalWithEdgeFallback({
    ensureLocal: host.ensureLocal,
    cloud: host.cloud,
    settings,
    selected,
    text,
    synthOpts,
    sink,
    signal,
  });
  host.cache.set(cacheKey, result, text);
  markVoiceHeard(host.db);
  return result;
}
