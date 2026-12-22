import { z } from 'zod';

/**
 * v7.22：语音引擎、输入模式与会话状态枚举（从 voice.ts 抽出，避免主契约文件超过行数门禁）。
 * 导出路径经 voice.ts 的 `export *` 保持不变。
 */

// ---------- 引擎与输入模式 ----------

/** ASR 引擎：目前仅 sherpa-onnx 本地推理；none=关闭识别 */
export const VOICE_ASR_ENGINES = ['sherpa_onnx', 'none'] as const;
/** TTS 引擎：sherpa-onnx 本地推理 / tencent 腾讯云在线 / edge 微软 Edge 在线（免密钥）/ none=关闭朗读 */
export const VOICE_TTS_ENGINES = ['sherpa_onnx', 'tencent', 'edge', 'none'] as const;
/** 朗读模型：melo=单声低延迟（VITS 中英）；kokoro=多角色声线；matcha=快速单声 */
export const VOICE_TTS_MODELS = ['melo', 'kokoro', 'matcha'] as const;
/** 语音输入模式：ptt=按住说话；vad=免手持续聆听（半双工） */
export const VOICE_INPUT_MODES = ['ptt', 'vad'] as const;
/** M4 免手聆听灵敏度：影响 VAD 起始阈值相对底噪的倍率（2.6/3.2/3.8） */
export const VAD_SENSITIVITIES = ['high', 'balanced', 'low'] as const;

export const voiceAsrEngineSchema = z.enum(VOICE_ASR_ENGINES);
export const voiceTtsEngineSchema = z.enum(VOICE_TTS_ENGINES);
export const voiceTtsModelSchema = z.enum(VOICE_TTS_MODELS);
export const voiceInputModeSchema = z.enum(VOICE_INPUT_MODES);
export const vadSensitivitySchema = z.enum(VAD_SENSITIVITIES);
export type VoiceAsrEngine = z.infer<typeof voiceAsrEngineSchema>;
export type VoiceTtsEngine = z.infer<typeof voiceTtsEngineSchema>;
export type VoiceTtsModel = z.infer<typeof voiceTtsModelSchema>;
export type VoiceInputMode = z.infer<typeof voiceInputModeSchema>;
export type VadSensitivity = z.infer<typeof vadSensitivitySchema>;

/** 语音会话状态（SSE voice_state 载荷）；与 @wbfm/voice 状态机取值一致 */
export const VOICE_STATES = ['idle', 'listening', 'thinking', 'speaking'] as const;
export const voiceStateSchema = z.enum(VOICE_STATES);
export type VoiceState = z.infer<typeof voiceStateSchema>;
