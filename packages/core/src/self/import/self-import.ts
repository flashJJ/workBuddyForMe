import {
  SELF_IMPORT_MAX_DATES,
  SELF_IMPORT_MAX_DESIRES,
  SELF_IMPORT_MAX_MEMORIES,
} from '@wbfm/shared/constants';
import type { SelfImportPayload } from '@wbfm/shared/types';
import {
  isRecord,
  sanitizeDate,
  sanitizeDesire,
  sanitizeMemory,
  sanitizeProfile,
  sanitizeStrategy,
  text,
  type SelfImportDateInput,
  type SelfImportDesireInput,
  type SelfImportMemoryInput,
  type SelfImportStrategyInput,
  type SelfImportValidation,
} from './self-import-sanitize';

export type {
  SelfImportDateInput,
  SelfImportDesireInput,
  SelfImportEnvelope,
  SelfImportErrorReason,
  SelfImportMemoryInput,
  SelfImportProfileInput,
  SelfImportStrategyInput,
  SelfImportValidation,
} from './self-import-sanitize';

/**
 * v5.9 导入校验与逐条裁剪：只接受本应用导出格式；
 * 任何字段不合法就丢弃该条，不因单条脏数据拒绝整份文件。
 */

/**
 * 校验导出文件并裁剪为可安全落库的输入。
 * `bytes` 为请求体字节数；超过 2MB 直接拒绝。
 */
export function validateSelfImport(
  raw: unknown,
  options: { bytes?: number; maxBytes: number },
): SelfImportValidation {
  if (options.bytes !== undefined && options.bytes > options.maxBytes) {
    return { ok: false, reason: 'too_large' };
  }
  if (!isRecord(raw) || raw.format !== 'wbfm-self-export') {
    return { ok: false, reason: 'format' };
  }
  if (raw.version !== 1) return { ok: false, reason: 'version' };
  if (!isRecord(raw.self) || typeof raw.self.selfKey !== 'string' || !raw.self.selfKey.trim()) {
    return { ok: false, reason: 'selfKey' };
  }

  const memories = Array.isArray(raw.memories)
    ? raw.memories
        .slice(0, SELF_IMPORT_MAX_MEMORIES)
        .map(sanitizeMemory)
        .filter((item): item is SelfImportMemoryInput => item !== null)
    : [];
  const desires = Array.isArray(raw.desires)
    ? raw.desires
        .slice(0, SELF_IMPORT_MAX_DESIRES)
        .map(sanitizeDesire)
        .filter((item): item is SelfImportDesireInput => item !== null)
    : [];
  const strategies = Array.isArray(raw.strategies)
    ? raw.strategies
        .slice(0, SELF_IMPORT_MAX_DESIRES)
        .map(sanitizeStrategy)
        .filter((item): item is SelfImportStrategyInput => item !== null)
    : [];
  const dates = Array.isArray(raw.dates)
    ? raw.dates
        .slice(0, SELF_IMPORT_MAX_DATES)
        .map(sanitizeDate)
        .filter((item): item is SelfImportDateInput => item !== null)
    : [];

  return {
    ok: true,
    envelope: {
      sourceSelfKey: raw.self.selfKey.trim(),
      sourceDisplayName: text(raw.self.displayName, 30),
      profile: sanitizeProfile(raw.self.profile),
      memories,
      desires,
      strategies,
      dates,
    },
  };
}

/** 兼容类型导出：调用方只需知道接受的是导出快照 */
export type SelfExportLike = SelfImportPayload;
