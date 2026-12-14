import {
  canBundleActionAsset,
  canUseActionAsset,
  type ActionAssetDescriptor,
  type ActionAssetUseFailure,
} from '@wbfm/shared/schemas';
import { ACCESS_VALUES, RIGS } from './constants';
import { enumValue } from './normalize';
import type {
  MotionDraft,
  UnifiedAccess,
  UnifiedAccessState,
  UnifiedBundleState,
  UnifiedRig,
} from './types';

/** preview 复用共享加载/动态门；story/idlePool 另要求明确许可。 */
function licenseForUse(draft: MotionDraft, access: UnifiedAccess): UnifiedAccessState {
  if (access === 'preview') return { ok: true, reason: 'allowed' };
  const license = draft.license;
  const values = [license.commercial, license.modification, license.redistribution];
  if (license.id === 'unknown' || values.includes('unknown')) {
    return { ok: false, reason: 'license-unknown' };
  }
  if (values.includes('no')) return { ok: false, reason: 'license-denied' };
  return { ok: true, reason: 'allowed' };
}

export function evaluateAccess(
  draft: MotionDraft,
  access: UnifiedAccess,
  rig: UnifiedRig | undefined,
): UnifiedAccessState {
  if (!draft.metadataValid || draft.issues.includes('identity-conflict')) {
    return { ok: false, reason: draft.issues.includes('identity-conflict') ? 'metadata-conflict' : 'metadata-invalid' };
  }
  if (!rig) return { ok: false, reason: 'rig-unknown' };
  if (draft.usage === 'unknown') return { ok: false, reason: 'usage' };

  // 显式 descriptor 与旧记录共用同一道门；unknown usage 不猜分类。
  const result = canUseActionAsset(draft as unknown as ActionAssetDescriptor, {
    rig,
    // idlePool 会同时拒绝非 idle 请求和非 idle 资产，不改写调用方用途。
    usage: draft.usage,
    access,
  });
  if (!result.ok) return { ok: false, reason: result.reason as ActionAssetUseFailure };
  return licenseForUse(draft, access);
}

export function evaluatePlayability(
  draft: MotionDraft,
  rig: UnifiedRig | undefined,
): Record<UnifiedAccess, UnifiedAccessState> {
  return Object.fromEntries(ACCESS_VALUES.map((access) => [
    access,
    evaluateAccess(draft, access, rig),
  ])) as Record<UnifiedAccess, UnifiedAccessState>;
}

export function evaluateBundle(draft: MotionDraft): UnifiedBundleState {
  if (!draft.metadataValid) return { ok: false, reason: 'metadata-invalid' };
  if (!['builtin', 'capability-pack'].includes(draft.distribution)) {
    return { ok: false, reason: 'distribution' };
  }
  if (draft.license.redistribution === 'unknown' || draft.license.id === 'unknown') {
    return { ok: false, reason: 'license-unknown' };
  }
  if (draft.license.redistribution === 'no') return { ok: false, reason: 'license-denied' };
  if (!draft.checksum) return { ok: false, reason: 'checksum-missing' };
  if (!draft.sourceUrl && !draft.license.evidenceRef) return { ok: false, reason: 'source-missing' };
  if (!draft.descriptor) return { ok: false, reason: 'metadata-invalid' };
  if (!canBundleActionAsset(draft.descriptor)) return { ok: false, reason: 'review-required' };
  return { ok: true, reason: 'allowed' };
}

export function normalizeRig(value: unknown): UnifiedRig | undefined {
  return enumValue(RIGS, value);
}
