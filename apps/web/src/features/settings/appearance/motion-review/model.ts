import {
  ACTION_ACCESS,
  ACTION_USAGES,
  actionAssetLicenseSchema,
  CAPABILITY_VALUES,
  LICENSE_VALUES,
  LOOP_QUALITIES,
  REVIEW_STATUSES,
  type MotionAsset,
  type MotionReviewUpdateInput,
} from '@wbfm/shared/schemas';

export const REVIEW_USAGES = ACTION_USAGES;

export type ReviewDraft = {
  usage: string;
  reviewStatus: string;
  access: string[];
  vrm0: string;
  vrm1: string;
  live2d: string;
  loopQuality: string;
  licenseId: string;
  commercial: string;
  modification: string;
  redistribution: string;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function enumValue(values: readonly string[], value: unknown, fallback: string): string {
  return typeof value === 'string' && values.includes(value) ? value : fallback;
}

export function reviewDraftFromMotion(motion: MotionAsset): ReviewDraft {
  const performance = record(motion.performance);
  const rig = record(performance.rigCompatibility);
  const license = record(performance.license);
  const access = Array.isArray(performance.access)
    ? performance.access.filter((value): value is string =>
      typeof value === 'string' && ACTION_ACCESS.includes(value as typeof ACTION_ACCESS[number]))
    : [];
  return {
    usage: enumValue(ACTION_USAGES, performance.usage, 'unknown'),
    reviewStatus: enumValue(REVIEW_STATUSES, performance.reviewStatus, 'acquired'),
    access,
    vrm0: enumValue(CAPABILITY_VALUES, rig.vrm0, 'unknown'),
    vrm1: enumValue(CAPABILITY_VALUES, rig.vrm1, 'unknown'),
    live2d: enumValue(CAPABILITY_VALUES, rig.live2d, 'unknown'),
    loopQuality: enumValue(LOOP_QUALITIES, performance.loopQuality, 'unknown'),
    licenseId: typeof license.id === 'string' ? license.id : 'unknown',
    commercial: enumValue(LICENSE_VALUES, license.commercial, 'unknown'),
    modification: enumValue(LICENSE_VALUES, license.modification, 'unknown'),
    redistribution: enumValue(LICENSE_VALUES, license.redistribution, 'unknown'),
  };
}

function changedEnum(
  patch: Record<string, unknown>, key: string, next: string, before: unknown,
): void {
  if (next !== before) patch[key] = next;
}

/** 只提交用户实际改动的字段；旧记录的 unknown/空 access 不会因保存其他项被顺带补全。 */
export function motionReviewChanges(
  motion: MotionAsset,
  draft: ReviewDraft,
): Record<string, unknown> {
  const input = motionReviewPatch(motion, draft);
  const { expectedUpdatedAt: _lock, ...changes } = input;
  return changes;
}

export function hasUnsafeLegacyMetadata(motion: MotionAsset): boolean {
  if (motion.performanceValid === false) return true;
  const performance = record(motion.performance);
  const rig = performance.rigCompatibility;
  const license = performance.license;
  // 非对象域无法安全深合并；非法枚举可能在只改其他键时继续触发整单严格校验失败。
  const isObject = (value: unknown) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
  if (performance.rigCompatibility != null && !isObject(rig)) return true;
  if (performance.license != null && !isObject(license)) return true;
  if (isObject(rig)) {
    for (const key of ['vrm0', 'vrm1', 'live2d']) {
      const value = (rig as Record<string, unknown>)[key];
      if (value !== undefined && !(CAPABILITY_VALUES as readonly unknown[]).includes(value)) return true;
    }
  }
  if (license != null) {
    // 与 core 合并后的严格描述符使用同一许可形状；未知键/空 id/坏 evidence 也会导致 422。
    const strict = actionAssetLicenseSchema.partial().safeParse(license);
    if (!strict.success) return true;
  }
  return false;
}

export function canSubmitReview(motion: MotionAsset, draft: ReviewDraft): boolean {
  if (hasUnsafeLegacyMetadata(motion)) return false;
  if (Object.keys(motionReviewChanges(motion, draft)).length === 0) return false;
  if (draft.licenseId.trim().length < 1 || draft.licenseId.trim().length > 120) return false;
  const accessChanged = motionReviewChanges(motion, draft).access !== undefined;
  return !accessChanged || draft.access.length > 0;
}

export function motionReviewPatch(
  motion: MotionAsset,
  draft: ReviewDraft,
): MotionReviewUpdateInput {
  const before = reviewDraftFromMotion(motion);
  const patch: Record<string, unknown> = {};
  changedEnum(patch, 'usage', draft.usage, before.usage);
  changedEnum(patch, 'reviewStatus', draft.reviewStatus, before.reviewStatus);
  changedEnum(patch, 'loopQuality', draft.loopQuality, before.loopQuality);
  if (draft.access.join('\n') !== before.access.join('\n')) patch.access = draft.access;
  const rig: Record<string, string> = {};
  for (const key of ['vrm0', 'vrm1', 'live2d'] as const) {
    if (draft[key] !== before[key]) rig[key] = draft[key];
  }
  if (Object.keys(rig).length > 0) patch.rigCompatibility = rig;
  const license: Record<string, string> = {};
  if (draft.licenseId.trim() !== before.licenseId) license.id = draft.licenseId.trim();
  for (const key of ['commercial', 'modification', 'redistribution'] as const) {
    if (draft[key] !== before[key]) license[key] = draft[key];
  }
  if (Object.keys(license).length > 0) patch.license = license;
  return {
    ...patch,
    ...(motion.updatedAt ? { expectedUpdatedAt: motion.updatedAt } : {}),
  } as MotionReviewUpdateInput;
}
