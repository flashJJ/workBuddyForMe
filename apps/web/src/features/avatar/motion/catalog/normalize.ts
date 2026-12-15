import {
  ACTION_ACCESS,
  ACTION_DISTRIBUTIONS,
  ACTION_SOURCE_KINDS,
  ACTION_USAGES,
  CAPABILITY_VALUES,
  LICENSE_VALUES,
  LOOP_QUALITIES,
  REVIEW_STATUSES,
  buildMotionId,
} from '@wbfm/shared/schemas';
import {
  UNKNOWN_LICENSE,
  emptyRigCompatibility,
  nonEmptyString,
  validChecksum,
} from './constants';
import type {
  MotionDraft,
  UnifiedAccess,
  UnifiedLicense,
  UnifiedRig,
  UnifiedRigStatus,
} from './types';

/** media.motionAssetSchema 允许 fileRef=120；加上 `motion:` 后最长 127。 */
export const MAX_LEGACY_MOTION_ID_LENGTH = 127;

export function enumValue<T extends string>(
  values: readonly T[],
  value: unknown,
): T | undefined {
  return typeof value === 'string' && values.includes(value as T) ? value as T : undefined;
}

function readEnum<T extends string>(
  record: Record<string, unknown>,
  key: string,
  values: readonly T[],
  fallback: T,
  issues: string[],
): T {
  const value = record[key];
  if (value === undefined || value === null) return fallback;
  const parsed = enumValue(values, value);
  if (!parsed) issues.push(`invalid-${key}`);
  return parsed ?? fallback;
}

function readAccess(value: unknown, issues: string[]): UnifiedAccess[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    issues.push('invalid-access');
    return [];
  }
  const result = value.flatMap((item) => {
    const parsed = enumValue(ACTION_ACCESS, item);
    if (!parsed) issues.push('invalid-access');
    return parsed ? [parsed] : [];
  });
  return [...new Set(result)];
}

function readLicense(value: unknown, issues: string[]): UnifiedLicense {
  if (value === undefined || value === null) return { ...UNKNOWN_LICENSE };
  if (!isObject(value)) {
    issues.push('invalid-license');
    return { ...UNKNOWN_LICENSE };
  }
  const id = nonEmptyString(value.id);
  if (!id) issues.push('invalid-license-id');
  const readTriState = (key: 'commercial' | 'modification' | 'redistribution') => {
    const parsed = readEnum(value, key, LICENSE_VALUES, 'unknown', issues);
    return parsed;
  };
  const evidenceRef = nonEmptyString(value.evidenceRef);
  if (value.evidenceRef !== undefined && !evidenceRef) issues.push('invalid-license-evidence');
  return {
    id: id ?? 'unknown',
    commercial: readTriState('commercial'),
    modification: readTriState('modification'),
    redistribution: readTriState('redistribution'),
    ...(evidenceRef ? { evidenceRef } : {}),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRig(value: unknown, issues: string[]): Record<UnifiedRig, UnifiedRigStatus> {
  const result = emptyRigCompatibility() as Record<UnifiedRig, UnifiedRigStatus>;
  if (value === undefined || value === null) return result;
  if (!isObject(value)) {
    issues.push('invalid-rigCompatibility');
    return result;
  }
  for (const rig of ['vrm0', 'vrm1', 'live2d'] as const) {
    const parsed = readEnum(value, rig, CAPABILITY_VALUES, 'unknown', issues);
    result[rig] = parsed;
  }
  return result;
}

function readPositiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function readDuration(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export interface DraftDefaults {
  sourceKind: MotionDraft['sourceKind'];
  usage: MotionDraft['usage'];
  distribution: MotionDraft['distribution'];
  reviewStatus: MotionDraft['reviewStatus'];
  provenance: MotionDraft['provenance'];
  access?: UnifiedAccess[];
  legacyIds?: string[];
}

/** 只归一化元数据；不调用 motion schema 的严格 parse，以免旧行缺新字段被拒绝。 */
export function draftFromRecord(
  input: unknown,
  defaults: DraftDefaults,
): { draft?: MotionDraft; invalidId: boolean } {
  if (!isObject(input)) return { invalidId: true };
  const issues: string[] = [];
  const fileRef = nonEmptyString(input.fileRef);
  const rawId = nonEmptyString(input.id);
  const legacyMotionId = fileRef ? buildMotionId(fileRef) : undefined;
  if (defaults.provenance === 'legacy-record' && !fileRef) return { invalidId: true };
  const id = nonEmptyString(input.canonicalId)
    ?? (defaults.provenance === 'legacy-record' ? legacyMotionId : rawId);
  if (!id || id.length > MAX_LEGACY_MOTION_ID_LENGTH) return { invalidId: true };
  if (input.checksum != null && !validChecksum(input.checksum)) issues.push('invalid-checksum');
  const checksum = validChecksum(input.checksum);
  const byteLength = input.byteLength == null ? undefined : readPositiveInt(input.byteLength);
  if (input.byteLength != null && byteLength === undefined) issues.push('invalid-byteLength');
  const durationMs = input.durationMs == null ? undefined : readDuration(input.durationMs);
  if (input.durationMs != null && durationMs === undefined) issues.push('invalid-durationMs');
  const declaredLegacy = readAliases(input.legacyIds, issues);
  const legacyIds = [...new Set([
    ...(defaults.legacyIds ?? []),
    ...(defaults.provenance === 'legacy-record' && legacyMotionId ? [legacyMotionId] : []),
    ...declaredLegacy,
  ])].filter((alias) => alias !== id);
  // SQL/API 常把未填写的新列返回为 null；null/undefined 不视为“明确提供的值”，
  // 以免合并时与另一行的有效值被误判为冲突。
  const provided = new Set(Object.keys(input).filter((key) =>
    input[key] !== undefined && input[key] !== null));
  return {
    draft: {
      catalogKey: id,
      id,
      legacyIds,
      sourceIds: rawId && rawId !== id ? [rawId] : [],
      sourceKind: readEnum(input, 'sourceKind', ACTION_SOURCE_KINDS, defaults.sourceKind, issues),
      usage: input.usage === 'unknown'
        ? 'unknown'
        : readEnum(input, 'usage', ACTION_USAGES, defaults.usage, issues),
      distribution: readEnum(input, 'distribution', ACTION_DISTRIBUTIONS, defaults.distribution, issues),
      access: input.access === undefined || input.access === null
        ? [...(defaults.access ?? [])]
        : readAccess(input.access, issues),
      reviewStatus: readEnum(input, 'reviewStatus', REVIEW_STATUSES, defaults.reviewStatus, issues),
      rigCompatibility: readRig(input.rigCompatibility, issues),
      license: readLicense(input.license, issues),
      loopQuality: readEnum(input, 'loopQuality', LOOP_QUALITIES, 'unknown', issues),
      provenance: defaults.provenance,
      metadataValid: issues.length === 0,
      issues,
      provided,
      ...(nonEmptyString(input.name) ? { name: nonEmptyString(input.name) } : {}),
      ...(fileRef ? { fileRef } : {}),
      ...(checksum ? { checksum } : {}),
      ...(byteLength ? { byteLength } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(nonEmptyString(input.sourceUrl) ? { sourceUrl: nonEmptyString(input.sourceUrl) } : {}),
      ...(nonEmptyString(input.author) ? { author: nonEmptyString(input.author) } : {}),
    },
    invalidId: false,
  };
}

export function readAliases(value: unknown, issues: string[]): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    issues.push('invalid-legacyIds');
    return [];
  }
  return value.flatMap((item) => {
    const alias = nonEmptyString(item);
    if (!alias || alias.length > MAX_LEGACY_MOTION_ID_LENGTH) issues.push('invalid-legacyIds');
    return alias && alias.length <= MAX_LEGACY_MOTION_ID_LENGTH ? [alias] : [];
  });
}

export function draftFromMotion(motion: { id: string; durationMs: number }): MotionDraft {
  const result = draftFromRecord({
    id: motion.id,
    durationMs: motion.durationMs,
  }, {
    sourceKind: 'procedural', usage: 'unknown', distribution: 'builtin',
    reviewStatus: 'acquired', provenance: 'procedural', access: ['preview', 'story'],
  });
  if (!result.draft) throw new Error(`invalid procedural motion id: ${motion.id}`);
  return result.draft;
}
