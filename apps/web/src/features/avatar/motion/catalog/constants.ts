import {
  ACTION_ACCESS,
  ACTION_DISTRIBUTIONS,
  ACTION_SOURCE_KINDS,
  ACTION_USAGES,
  CAPABILITY_VALUES,
  LICENSE_VALUES,
  LOOP_QUALITIES,
  REVIEW_STATUSES,
} from '@wbfm/shared/schemas';

export const SOURCE_KINDS = [...ACTION_SOURCE_KINDS, 'unknown'] as const;
export const USAGES = [...ACTION_USAGES, 'unknown'] as const;
export const DISTRIBUTIONS = [...ACTION_DISTRIBUTIONS, 'unknown'] as const;
export const ACCESS_VALUES = ACTION_ACCESS;
export const REVIEW_VALUES = REVIEW_STATUSES;
export const RIGS = ['vrm0', 'vrm1', 'live2d'] as const;
export const RIG_VALUES = CAPABILITY_VALUES;
export const LOOP_VALUES = LOOP_QUALITIES;
export const LICENSE_VALUES_KNOWN = LICENSE_VALUES;

export const UNKNOWN_LICENSE = Object.freeze({
  id: 'unknown',
  commercial: 'unknown' as const,
  modification: 'unknown' as const,
  redistribution: 'unknown' as const,
});

export function emptyRigCompatibility() {
  return { vrm0: 'unknown', vrm1: 'unknown', live2d: 'unknown' } as const;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

export function validChecksum(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}
