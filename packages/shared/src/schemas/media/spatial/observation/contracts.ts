/** v7.67 M0：主动观察场景摘要常量、schema 与间隔归一。 */
import { z } from 'zod';

export const OBSERVATION_INTERVAL_MIN_SEC = 60;
export const OBSERVATION_INTERVAL_MAX_SEC = 86_400;
export const OBSERVATION_INTERVAL_DEFAULT_SEC = 300;
export const OBSERVATION_INTERVAL_PRESETS_SEC = [120, 300, 900, 1800] as const;
export const OBSERVATION_SCENE_TTL_MS = 120_000;
export const OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS = 600_000;
export const OBSERVATION_PROACTIVE_MIN_INTERVAL_MS = 300_000;
export const OBSERVATION_AUDIT_RING_MAX = 64;
export const OBSERVATION_SUMMARY_MAX_LEN = 280;
export const OBSERVATION_TARGET_LABEL_MAX_LEN = 40;
export const OBSERVATION_TARGET_MAX = 8;
export const OBSERVATION_SUGGESTION_TEXT_MAX_LEN = 120;

/** 观察运行时新增的稳定 reason token；均满足审计白名单正则（≤40 字符小写 token）。 */
export const OBSERVATION_RUNTIME_REASON_TOKENS = [
  'scheduled-disabled', 'interval-invalid', 'screenshot-disabled', 'cloud-disabled',
  'cloud-unauthorized', 'permission-denied', 'capture-timeout', 'capture-unavailable',
  'no-vision-model', 'analysis-timeout', 'analysis-failed', 'invalid-output', 'sensitive-scene',
  'foreground-unavailable',
] as const;

export const OBSERVATION_SCENE_SOURCES = ['metadata', 'uia', 'screenshot'] as const;
export type ObservationSceneSource = (typeof OBSERVATION_SCENE_SOURCES)[number];
export const OBSERVATION_SCENE_PROVIDERS = ['none', 'local', 'cloud'] as const;
export type ObservationSceneProvider = (typeof OBSERVATION_SCENE_PROVIDERS)[number];
export const OBSERVATION_SALIENCE = ['low', 'normal', 'high'] as const;
export type ObservationSalience = (typeof OBSERVATION_SALIENCE)[number];
export const OBSERVATION_SUGGESTION_KINDS = ['explain', 'guide', 'check', 'none'] as const;
export type ObservationSuggestionKind = (typeof OBSERVATION_SUGGESTION_KINDS)[number];

export const OBSERVATION_FINGERPRINT_PATTERN = /^[a-z0-9:-]{1,64}$/;
export const OBSERVATION_AUDIT_TOKEN_PATTERN = /^[a-z0-9.:-]{1,40}$/;

export const observationSceneRectSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
}).strict();
export type ObservationSceneRect = z.infer<typeof observationSceneRectSchema>;

export const observationSceneTargetSchema = z.object({
  label: z.string().trim().min(1).max(OBSERVATION_TARGET_LABEL_MAX_LEN).optional(),
  rect: observationSceneRectSchema.optional(),
  ref: z.string().trim().min(1).max(160).optional(),
  confidence: z.number().finite().min(0).max(1).optional(),
}).strict();
export type ObservationSceneTarget = z.infer<typeof observationSceneTargetSchema>;

export const observationSceneSuggestionSchema = z.object({
  kind: z.enum(OBSERVATION_SUGGESTION_KINDS),
  text: z.string().trim().max(OBSERVATION_SUGGESTION_TEXT_MAX_LEN),
}).strict();
export type ObservationSceneSuggestion = z.infer<typeof observationSceneSuggestionSchema>;

export const observationSceneSummarySchema = z.object({
  at: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  source: z.enum(OBSERVATION_SCENE_SOURCES),
  provider: z.enum(OBSERVATION_SCENE_PROVIDERS),
  fingerprint: z.string().regex(OBSERVATION_FINGERPRINT_PATTERN),
  summary: z.string().trim().min(1).max(OBSERVATION_SUMMARY_MAX_LEN),
  salience: z.enum(OBSERVATION_SALIENCE),
  sensitive: z.boolean(),
  displayId: z.string().trim().min(1).max(64).optional(),
  geometryVersion: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  targets: z.array(observationSceneTargetSchema).max(OBSERVATION_TARGET_MAX),
  suggestion: observationSceneSuggestionSchema.optional(),
}).strict();
export type ObservationSceneSummary = z.infer<typeof observationSceneSummarySchema>;

/** 合法整数保留；缺省/非法/越界回落默认 300 秒（授权判定仍由 evaluateObservationRequest 拒绝非法值）。 */
export function normalizeObservationIntervalSec(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) &&
    value >= OBSERVATION_INTERVAL_MIN_SEC && value <= OBSERVATION_INTERVAL_MAX_SEC
    ? value
    : OBSERVATION_INTERVAL_DEFAULT_SEC;
}

/** 归一空白并裁剪到上限；非字符串返回空串。 */
export function normalizeObservationText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}
