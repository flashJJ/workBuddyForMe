/** v7.67 M2：desktop ↔ core 内部观察分析通道契约（仅回环 + 内部凭证；帧不落盘/不写日志）。 */
import { z } from 'zod';
import {
  OBSERVATION_AUDIT_TOKEN_PATTERN,
  OBSERVATION_INTERVAL_MAX_SEC,
  OBSERVATION_INTERVAL_MIN_SEC,
  OBSERVATION_SUGGESTION_KINDS,
  OBSERVATION_SUGGESTION_TEXT_MAX_LEN,
  OBSERVATION_SUMMARY_MAX_LEN,
  OBSERVATION_TARGET_LABEL_MAX_LEN,
  OBSERVATION_TARGET_MAX,
  observationSceneSummarySchema,
} from './contracts';

/** 单帧 PNG 最大字节（仅内存/环回，不落盘） */
export const OBSERVATION_FRAME_MAX_BYTES = 6 * 1024 * 1024;
/** base64 编码后的最大字符数（留出 4/3 展开与取整余量） */
export const OBSERVATION_FRAME_BASE64_MAX_LEN = Math.ceil(OBSERVATION_FRAME_MAX_BYTES / 3) * 4;
/** 分析请求体上限：最大帧 base64 + 元数据余量 */
export const OBSERVATION_ANALYZE_MAX_BODY_BYTES = OBSERVATION_FRAME_BASE64_MAX_LEN + 64 * 1024;
/** 视觉分析默认超时 */
export const OBSERVATION_ANALYZE_TIMEOUT_MS = 30_000;
/** 内部观察分析端点路径（desktop main 调用；不走公开 token 断言） */
export const INTERNAL_OBSERVATION_ANALYZE_PATH = '/api/internal/v1/observation/analyze';
/** v7.67 M3：内部清理短 TTL 场景 store 端点（暂停/清除/关闭/停止时调用） */
export const INTERNAL_OBSERVATION_CLEAR_PATH = '/api/internal/v1/observation/clear';

const OBSERVATION_FRAME_EDGE_MAX = 16_384;
const OBSERVATION_FRAME_SOURCE_EDGE_MAX = 32_768;
const OBSERVATION_DISPLAY_ID_MAX = 64;
const OBSERVATION_ELEMENT_LABELS_MAX = OBSERVATION_TARGET_MAX;
const OBSERVATION_AUDIT_KINDS = ['foreground_metadata', 'uia_tree', 'screenshot', 'cloud_vision'] as const;
const OBSERVATION_AUDIT_RESULTS = ['success', 'empty', 'unavailable', 'invalid'] as const;
const OBSERVATION_ANALYZE_STATUSES = ['ok', 'degraded', 'sensitive', 'unavailable'] as const;

export const observationFrameSchema = z.object({
  imageBase64: z.string().min(1).max(OBSERVATION_FRAME_BASE64_MAX_LEN),
  mimeType: z.literal('image/png'),
  width: z.number().int().positive().max(OBSERVATION_FRAME_EDGE_MAX),
  height: z.number().int().positive().max(OBSERVATION_FRAME_EDGE_MAX),
  sourceWidth: z.number().int().positive().max(OBSERVATION_FRAME_SOURCE_EDGE_MAX),
  sourceHeight: z.number().int().positive().max(OBSERVATION_FRAME_SOURCE_EDGE_MAX),
  originX: z.number().int().nonnegative().max(OBSERVATION_FRAME_SOURCE_EDGE_MAX),
  originY: z.number().int().nonnegative().max(OBSERVATION_FRAME_SOURCE_EDGE_MAX),
  scaleFactor: z.number().finite().positive().max(1),
  displayId: z.string().trim().min(1).max(OBSERVATION_DISPLAY_ID_MAX).optional(),
  geometryVersion: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
}).strict();
export type ObservationFramePayload = z.infer<typeof observationFrameSchema>;

export const observationRequestSettingsSchema = z.object({
  petObservationEnabled: z.boolean().optional(),
  petObservationIntervalSec: z.number().int()
    .min(OBSERVATION_INTERVAL_MIN_SEC).max(OBSERVATION_INTERVAL_MAX_SEC).optional(),
  petObservationScreenshot: z.boolean().optional(),
  petCloudVision: z.boolean().optional(),
}).strict();
export type ObservationRequestSettings = z.infer<typeof observationRequestSettingsSchema>;

export const observationRequestContextSchema = z.object({
  locked: z.boolean().optional(),
  sleeping: z.boolean().optional(),
  meeting: z.boolean().optional(),
  fullscreen: z.boolean().optional(),
  privacy: z.boolean().optional(),
  userPaused: z.boolean().optional(),
  lowBattery: z.boolean().optional(),
  sensitiveApp: z.boolean().optional(),
}).strict();
export type ObservationRequestContext = z.infer<typeof observationRequestContextSchema>;

export const observationFallbackSchema = z.object({
  source: z.enum(['metadata', 'uia']),
  appLabel: z.string().trim().min(1).max(OBSERVATION_TARGET_LABEL_MAX_LEN).optional(),
  elementLabels: z.array(z.string().trim().min(1).max(OBSERVATION_TARGET_LABEL_MAX_LEN))
    .max(OBSERVATION_ELEMENT_LABELS_MAX).optional(),
}).strict();
export type ObservationFallbackInput = z.infer<typeof observationFallbackSchema>;

export const observationAnalyzeRequestSchema = z.object({
  mode: z.enum(['user_once', 'scheduled']),
  frame: observationFrameSchema,
  settings: observationRequestSettingsSchema,
  context: observationRequestContextSchema.optional(),
  fallback: observationFallbackSchema.optional(),
}).strict();
export type ObservationAnalyzeRequest = z.infer<typeof observationAnalyzeRequestSchema>;

export const observationAuditEventSchema = z.object({
  at: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  provider: z.string().regex(OBSERVATION_AUDIT_TOKEN_PATTERN),
  kind: z.enum(OBSERVATION_AUDIT_KINDS),
  allowed: z.boolean(),
  reason: z.string().regex(OBSERVATION_AUDIT_TOKEN_PATTERN),
  result: z.enum(OBSERVATION_AUDIT_RESULTS),
}).strict();
export type ObservationAuditEventPayload = z.infer<typeof observationAuditEventSchema>;

export const observationAnalyzeResponseSchema = z.object({
  status: z.enum(OBSERVATION_ANALYZE_STATUSES),
  scene: observationSceneSummarySchema.nullable(),
  audit: observationAuditEventSchema,
}).strict();
export type ObservationAnalyzeResponse = z.infer<typeof observationAnalyzeResponseSchema>;

/** 视觉模型输出草案 schema（不可信输入：仅白名单字段，未知字段一律拒绝）。 */
export const observationVisionDraftSchema = z.object({
  summary: z.string().trim().min(1).max(OBSERVATION_SUMMARY_MAX_LEN),
  salience: z.enum(['low', 'normal', 'high']),
  sensitive: z.boolean(),
  targets: z.array(z.object({
    label: z.string().trim().max(OBSERVATION_TARGET_LABEL_MAX_LEN).optional(),
    rect: z.object({
      x: z.number().finite(),
      y: z.number().finite(),
      width: z.number().finite(),
      height: z.number().finite(),
    }).strict().optional(),
    confidence: z.number().finite().min(0).max(1).optional(),
  }).strict()).max(OBSERVATION_TARGET_MAX).optional(),
  suggestion: z.object({
    kind: z.enum(OBSERVATION_SUGGESTION_KINDS),
    text: z.string().trim().max(OBSERVATION_SUGGESTION_TEXT_MAX_LEN),
  }).strict().optional(),
}).strict();
export type ObservationVisionDraft = z.infer<typeof observationVisionDraftSchema>;
