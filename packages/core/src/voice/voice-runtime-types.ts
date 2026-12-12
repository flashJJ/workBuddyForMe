import { VoiceEngineError, type DownloadProgress, type VoiceModelKind } from '@wbfm/voice';

export interface DownloadJob {
  kind: VoiceModelKind;
  /** 同 kind 可能有多个规格（两套 TTS 引擎），用 specId 区分活动任务归属 */
  specId: string;
  controller: AbortController;
  lastProgress: DownloadProgress | null;
}

export interface SynthResult {
  samples: Float32Array;
  sampleRate: number;
}

/** 空 PCM 不是成功合成：禁止写成 200 空 WAV 或入队静音帧。 */
export function requireAudio(result: SynthResult): SynthResult {
  if (result.samples.length === 0) {
    throw new VoiceEngineError('tts', '合成结果为空', '请重试或检查语音引擎与网络');
  }
  return result;
}

export interface TranscribeResult {
  text: string;
  lang: string | null;
}
