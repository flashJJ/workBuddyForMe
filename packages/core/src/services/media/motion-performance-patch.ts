import { ApiError } from '@wbfm/shared/errors';
import {
  actionAssetLicenseSchema,
  actionAssetRigCompatibilitySchema,
  motionPerformancePatchSchema,
  type MotionPerformancePatch,
} from '@wbfm/shared/schemas';

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validationError(error: { issues: Array<{ path: PropertyKey[]; message: string }> }) {
  return ApiError.validation('动作评审元数据校验失败', error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  })));
}

function mergeNested(
  current: JsonObject,
  key: 'license' | 'rigCompatibility',
  patch: JsonObject,
): JsonObject {
  const previous = current[key];
  if (previous != null && !isObject(previous)) {
    throw ApiError.conflict(`现有 ${key} 元数据不是对象，无法安全增量合并`);
  }
  const defaults = key === 'license'
    ? { id: 'unknown', commercial: 'unknown', modification: 'unknown', redistribution: 'unknown' }
    : { vrm0: 'unknown', vrm1: 'unknown', live2d: 'unknown' };
  const merged = { ...defaults, ...(isObject(previous) ? previous : {}), ...patch };
  const schema = key === 'license' ? actionAssetLicenseSchema : actionAssetRigCompatibilitySchema;
  const parsed = schema.safeParse(merged);
  if (!parsed.success) throw validationError(parsed.error);
  return parsed.data;
}

/**
 * 合并 performance JSON：只覆盖本接口白名单字段，其他既有键原样保留。
 * license/rigCompatibility 为逐键深合并；旧行缺省许可 id 时显式补 unknown，
 * 不猜测任何许可结论。调用方负责先解析并确认当前 JSON 是普通对象。
 */
export function mergeMotionPerformancePatch(
  current: JsonObject,
  input: unknown,
): JsonObject {
  const parsed = motionPerformancePatchSchema.safeParse(input);
  if (!parsed.success) throw validationError(parsed.error);
  const patch: MotionPerformancePatch = parsed.data;
  if (Object.keys(patch).length === 0) {
    throw ApiError.validation('至少提供一个评审元数据字段');
  }
  const next: JsonObject = { ...current };

  for (const key of [
    'usage', 'distribution', 'loopQuality', 'access', 'reviewStatus',
    'sourceUrl', 'author', 'durationMs',
  ] as const) {
    if (patch[key] !== undefined) next[key] = patch[key];
  }
  if (patch.license !== undefined) {
    next.license = mergeNested(current, 'license', patch.license);
  }
  if (patch.rigCompatibility !== undefined) {
    next.rigCompatibility = mergeNested(current, 'rigCompatibility', patch.rigCompatibility);
  }
  return next;
}
