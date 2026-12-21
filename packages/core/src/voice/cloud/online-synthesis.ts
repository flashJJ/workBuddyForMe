import type { TtsChunkSink } from '@wbfm/voice';
import type { ResolvedCharacterVoice, VoiceSettings } from '@wbfm/shared/schemas';
import { requireAudio, type SynthResult } from '../voice-runtime-types';
import type { VoiceCloudTts } from './voice-cloud-tts';

export interface OnlineSynthesisInput {
  cloud: VoiceCloudTts;
  settings: VoiceSettings;
  selected: ResolvedCharacterVoice;
  text: string;
  synthSpeed: number;
  sink?: TtsChunkSink;
  signal?: AbortSignal;
}

/**
 * v7.13：在线 TTS 优先与失败回退判定（从 voice-runtime 抽离，守行数门禁）。
 * 返回 null 表示应回退本地引擎；已向下游发出过分片时直接抛出，避免重复朗读。
 */
export async function trySynthesizeOnline(input: OnlineSynthesisInput): Promise<SynthResult | null> {
  const { cloud, settings, selected, text, synthSpeed, sink, signal } = input;
  const online = cloud.ensure(settings, {
    edgeVoice: selected.edgeVoice,
    tencentVoiceType: selected.tencentVoiceType,
  });
  if (!online) return null;
  let emitted = false;
  const onlineSink: TtsChunkSink = (chunk) => {
    if (chunk.samples.length > 0) {
      emitted = true;
      sink?.(chunk);
    }
  };
  try {
    const opts = { speed: synthSpeed, ...(signal ? { signal } : {}) };
    if (online.synthesizeStream) {
      return requireAudio(await online.synthesizeStream(text, opts, onlineSink));
    }
    const result = requireAudio(await online.synthesize(text, opts));
    onlineSink(result);
    return result;
  } catch (error) {
    if (signal?.aborted || emitted) throw error;
    console.warn('[voice:tts] 在线合成失败，回退本地引擎：', (error as Error).message);
    return null;
  }
}
