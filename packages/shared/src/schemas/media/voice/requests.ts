import { z } from 'zod';
import { VOICE_TTS_MODELS } from './engines';

/**
 * v7.22：语音请求/响应与模型状态契约（从 voice.ts 抽出，避免主契约文件超过行数门禁）。
 * 导出路径经 voice.ts 的 `export *` 保持不变。
 */

/** POST /api/voice/asr 请求体（multipart 字段的 JSON 侧描述，供文档/校验复用） */
export const voiceAsrRequestSchema = z.object({
  /** WAV 字节（路由层从 multipart 取，此 schema 描述契约） */
  sampleRate: z.number().int().min(8000).max(48000),
});
export type VoiceAsrRequest = z.infer<typeof voiceAsrRequestSchema>;

export const voiceAsrResponseSchema = z.object({
  text: z.string(),
  lang: z.string().nullable(),
});
export type VoiceAsrResponse = z.infer<typeof voiceAsrResponseSchema>;

/** POST /api/voice/tts（单句合成；v7.13 支持按角色取声） */
export const voiceTtsRequestSchema = z.object({
  text: z.string().min(1).max(2000),
  speakerId: z.number().int().min(0).max(102).optional(),
  speed: z.number().min(0.5).max(2).optional(),
  avatarModelId: z.string().trim().min(1).max(128).optional(),
});
export type VoiceTtsRequest = z.infer<typeof voiceTtsRequestSchema>;

/** 单个模型的下载/持久状态（GET models/status 的 downloads[kind]） */
export const voiceModelDownloadSchema = z.object({
  /** 是否存在活动下载任务 */
  active: z.boolean(),
  /** 与 voice_models 表 CHECK 约束一致 */
  status: z.enum(['missing', 'downloading', 'ready', 'error']),
  bytesTotal: z.number().int(),
  bytesDone: z.number().int(),
  error: z.string().nullable(),
});
export type VoiceModelDownload = z.infer<typeof voiceModelDownloadSchema>;

/** 模型文件齐备性（磁盘 stat 结果）。tts 状态以当前选中模型为准，另附两套引擎明细 */
export const voiceModelFileStatusSchema = z.object({
  asrReady: z.boolean(),
  ttsReady: z.boolean(),
  asrMissing: z.array(z.string()),
  ttsMissing: z.array(z.string()),
  asrTotalBytes: z.number().int(),
  ttsTotalBytes: z.number().int(),
  /** 当前选中的 TTS 模型 */
  activeTtsModel: z.enum(VOICE_TTS_MODELS),
  /** 两套 TTS 各自的文件就绪情况（供设置页下载引导） */
  ttsModels: z.array(
    z.object({
      model: z.enum(VOICE_TTS_MODELS),
      label: z.string(),
      totalBytes: z.number().int(),
      ready: z.boolean(),
      missing: z.array(z.string()),
    }),
  ),
});
export type VoiceModelFileStatus = z.infer<typeof voiceModelFileStatusSchema>;

/** 模型状态查询结果（文件齐备性 + 下载任务状态）。tts 按模型分别上报。 */
export const voiceModelStatusSchema = voiceModelFileStatusSchema.extend({
  downloads: z.object({
    asr: voiceModelDownloadSchema,
    /** 当前选中 TTS 模型的下载任务（旧消费端兼容入口） */
    tts: voiceModelDownloadSchema,
    /** 两套 TTS 引擎各自的下载任务，key 为 VOICE_TTS_MODELS */
    ttsByModel: z.record(voiceModelDownloadSchema),
  }),
});
export type VoiceModelStatus = z.infer<typeof voiceModelStatusSchema>;
