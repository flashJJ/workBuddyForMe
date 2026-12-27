/** v7.67 M0：场景摘要白名单裁剪与回应用途门控纯函数。 */
import {
  OBSERVATION_AUDIT_TOKEN_PATTERN,
  OBSERVATION_FINGERPRINT_PATTERN,
  OBSERVATION_PROACTIVE_MIN_INTERVAL_MS,
  OBSERVATION_SALIENCE,
  OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS,
  OBSERVATION_SCENE_PROVIDERS,
  OBSERVATION_SCENE_SOURCES,
  OBSERVATION_SCENE_TTL_MS,
  OBSERVATION_SUGGESTION_KINDS,
  OBSERVATION_SUGGESTION_TEXT_MAX_LEN,
  OBSERVATION_SUMMARY_MAX_LEN,
  OBSERVATION_TARGET_LABEL_MAX_LEN,
  OBSERVATION_TARGET_MAX,
  normalizeObservationText,
  observationSceneSummarySchema,
} from './contracts';
import type {
  ObservationSalience,
  ObservationSceneProvider,
  ObservationSceneRect,
  ObservationSceneSource,
  ObservationSceneSuggestion,
  ObservationSceneSummary,
  ObservationSceneTarget,
  ObservationSuggestionKind,
} from './contracts';
import { createObservationFingerprint } from './provider';

function normalizeOptionalText(value: unknown, maxLen: number): string | undefined {
  const text = normalizeObservationText(value, maxLen);
  return text ? text : undefined;
}

function sanitizeRect(raw: unknown): ObservationSceneRect | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const values = ['x', 'y', 'width', 'height'].map((key) => (
    typeof record[key] === 'number' && Number.isFinite(record[key]) ? Math.trunc(record[key] as number) : null
  ));
  if (values.some((value) => value === null)) return null;
  const [x, y, width, height] = values as [number, number, number, number];
  if (x < 0 || y < 0 || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function sanitizeTarget(raw: unknown): ObservationSceneTarget | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const label = normalizeOptionalText(record.label, OBSERVATION_TARGET_LABEL_MAX_LEN);
  const ref = normalizeOptionalText(record.ref, 160);
  const rect = sanitizeRect(record.rect);
  const confidence = typeof record.confidence === 'number' && Number.isFinite(record.confidence)
    ? Math.min(1, Math.max(0, record.confidence))
    : undefined;
  if (!label && !ref && !rect) return null;
  return {
    ...(label ? { label } : {}),
    ...(rect ? { rect } : {}),
    ...(ref ? { ref } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
  };
}

function sanitizeSuggestion(raw: unknown): ObservationSceneSuggestion | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const kind = typeof record.kind === 'string' &&
    (OBSERVATION_SUGGESTION_KINDS as readonly string[]).includes(record.kind)
    ? record.kind as ObservationSuggestionKind
    : null;
  if (!kind) return undefined;
  const text = normalizeObservationText(record.text, OBSERVATION_SUGGESTION_TEXT_MAX_LEN);
  if (kind === 'none' && !text) return undefined;
  return { kind, text };
}

/**
 * 白名单裁剪并 strict 校验：丢弃未知字段、裁剪超长文本、过滤非法目标；无法修复时返回 null。
 */
export function sanitizeObservationSceneSummary(raw: unknown): ObservationSceneSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const source = typeof record.source === 'string' &&
    (OBSERVATION_SCENE_SOURCES as readonly string[]).includes(record.source)
    ? record.source as ObservationSceneSource
    : null;
  const provider = typeof record.provider === 'string' &&
    (OBSERVATION_SCENE_PROVIDERS as readonly string[]).includes(record.provider)
    ? record.provider as ObservationSceneProvider
    : null;
  const salience = typeof record.salience === 'string' &&
    (OBSERVATION_SALIENCE as readonly string[]).includes(record.salience)
    ? record.salience as ObservationSalience
    : null;
  const summary = normalizeObservationText(record.summary, OBSERVATION_SUMMARY_MAX_LEN);
  const at = typeof record.at === 'number' && Number.isInteger(record.at) && record.at >= 0
    ? record.at
    : null;
  if (!source || !provider || !salience || !summary || at === null) return null;

  const displayId = normalizeOptionalText(record.displayId, 64);
  const geometryVersion = typeof record.geometryVersion === 'number' &&
    Number.isInteger(record.geometryVersion) && record.geometryVersion >= 0
    ? record.geometryVersion
    : undefined;
  const targets: ObservationSceneTarget[] = [];
  if (Array.isArray(record.targets)) {
    for (const item of record.targets) {
      if (targets.length >= OBSERVATION_TARGET_MAX) break;
      const target = sanitizeTarget(item);
      if (target) targets.push(target);
    }
  }
  const suggestion = sanitizeSuggestion(record.suggestion);
  const fingerprint = typeof record.fingerprint === 'string' &&
    OBSERVATION_FINGERPRINT_PATTERN.test(record.fingerprint)
    ? record.fingerprint
    : createObservationFingerprint({
      source,
      summary,
      ...(displayId ? { displayId } : {}),
      targets,
    });
  const candidate = {
    at,
    source,
    provider,
    fingerprint,
    summary,
    salience,
    sensitive: record.sensitive === true,
    ...(displayId ? { displayId } : {}),
    ...(geometryVersion !== undefined ? { geometryVersion } : {}),
    targets,
    ...(suggestion ? { suggestion } : {}),
  };
  const parsed = observationSceneSummarySchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export type ObservationSurfaceBlockReason =
  | 'low' | 'sensitive' | 'expired' | 'quiet' | 'typing' | 'meeting' | 'fullscreen'
  | 'privacy' | 'user-paused' | 'occupied' | 'cooldown-fingerprint' | 'cooldown-global';

export type ObservationSurfaceDecision =
  | { surface: true; reason: 'high' | 'normal' }
  | { surface: false; reason: ObservationSurfaceBlockReason };

export interface ObservationSurfaceInput {
  scene: Pick<ObservationSceneSummary, 'at' | 'fingerprint' | 'salience' | 'sensitive'>;
  now: number;
  lastProactiveAt?: number;
  lastFingerprintAt?: number;
  quiet?: boolean;
  typing?: boolean;
  meeting?: boolean;
  fullscreen?: boolean;
  privacy?: boolean;
  userPaused?: boolean;
  occupied?: boolean;
}

function isActiveCooldown(now: number, lastAt: number | undefined, cooldownMs: number): boolean {
  return typeof lastAt === 'number' && Number.isFinite(lastAt) && now - lastAt < cooldownMs;
}

/** 回应门控：先过期/敏感/低重视度/让位项，再同指纹与全局冷却。 */
export function decideObservationSurface(input: ObservationSurfaceInput): ObservationSurfaceDecision {
  const { scene, now } = input;
  const age = now - scene.at;
  if (!Number.isFinite(age) || age < 0 || age > OBSERVATION_SCENE_TTL_MS) {
    return { surface: false, reason: 'expired' };
  }
  if (scene.sensitive) return { surface: false, reason: 'sensitive' };
  if (scene.salience === 'low') return { surface: false, reason: 'low' };
  if (input.quiet) return { surface: false, reason: 'quiet' };
  if (input.typing) return { surface: false, reason: 'typing' };
  if (input.meeting) return { surface: false, reason: 'meeting' };
  if (input.fullscreen) return { surface: false, reason: 'fullscreen' };
  if (input.privacy) return { surface: false, reason: 'privacy' };
  if (input.userPaused) return { surface: false, reason: 'user-paused' };
  if (input.occupied) return { surface: false, reason: 'occupied' };
  if (isActiveCooldown(now, input.lastFingerprintAt, OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS)) {
    return { surface: false, reason: 'cooldown-fingerprint' };
  }
  if (isActiveCooldown(now, input.lastProactiveAt, OBSERVATION_PROACTIVE_MIN_INTERVAL_MS)) {
    return { surface: false, reason: 'cooldown-global' };
  }
  return { surface: true, reason: scene.salience === 'high' ? 'high' : 'normal' };
}

/** 运行期 reason token 均满足 observationAuditEvent 的 token 白名单正则。 */
export function isObservationAuditToken(value: string): boolean {
  return OBSERVATION_AUDIT_TOKEN_PATTERN.test(value);
}
