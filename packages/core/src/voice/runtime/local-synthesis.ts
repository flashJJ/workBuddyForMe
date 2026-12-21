import {
  VoiceEngineError,
  type TtsChunkSink,
  type TtsEngine,
  type TtsSynthOptions,
} from '@wbfm/voice';
import type { ResolvedCharacterVoice, VoiceSettings } from '@wbfm/shared/schemas';
import type { VoiceCloudTts } from '../cloud/voice-cloud-tts';
import { requireAudio, type SynthResult } from '../voice-runtime-types';

export interface LocalSynthesisInput {
  ensureLocal: () => Promise<TtsEngine>;
  cloud: VoiceCloudTts;
  settings: VoiceSettings;
  selected: ResolvedCharacterVoice;
  text: string;
  synthOpts: TtsSynthOptions;
  sink?: TtsChunkSink;
  signal?: AbortSignal;
}

/**
 * v7.14：本地 TTS 合成 + 模型缺失时的 Edge 在线兜底（从 VoiceRuntime 拆出守行数上限）。
 * 仅当用户选择的引擎是 sherpa_onnx 且本地引擎创建失败时降级在线音色，并明示日志。
 */
export async function synthesizeLocalWithEdgeFallback(
  input: LocalSynthesisInput,
): Promise<SynthResult> {
  const { ensureLocal, cloud, settings, selected, text, synthOpts, sink, signal } = input;
  const engine = await ensureLocal().catch((error: unknown) => {
    if (signal?.aborted || settings.ttsEngine !== 'sherpa_onnx') throw error;
    const fallback = cloud.ensure(
      { ...settings, ttsEngine: 'edge' },
      { edgeVoice: selected.edgeVoice },
    );
    if (!fallback) throw error;
    console.warn('[voice:tts] 本地语音模型未就绪，自动降级 Edge 在线音色：', (error as Error).message);
    return fallback;
  });
  if (signal?.aborted) throw new VoiceEngineError('tts', '合成已取消');
  const result = engine.synthesizeStream
    ? await engine.synthesizeStream(text, synthOpts, (chunk) => {
        if (chunk.samples.length > 0) sink?.(chunk);
      })
    : await engine.synthesize(text, synthOpts);
  requireAudio(result);
  if (!engine.synthesizeStream) sink?.(result);
  return result;
}
