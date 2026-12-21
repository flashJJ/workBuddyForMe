import type { SettingsRepository } from '@wbfm/database';
import {
  CAPABILITY_PACK_IDS,
  type AppliedPackRecord,
  type CapabilityPackId,
  type CapabilityPacksState,
} from '@wbfm/shared/capabilities';

/** v7.14：傻瓜包应用状态存 settings_kv（无 DB schema 迁移） */
export const CAPABILITY_PACKS_KEY = 'capability-packs';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 容错净化：未知包/非法字段丢弃，旧备份缺字段补默认 */
export function sanitizePacksState(raw: unknown): CapabilityPacksState {
  if (!isRecord(raw) || !isRecord(raw.applied)) return { version: 1, applied: {} };
  const applied: Partial<Record<CapabilityPackId, AppliedPackRecord>> = {};
  for (const packId of CAPABILITY_PACK_IDS) {
    const item = raw.applied[packId];
    if (!isRecord(item)) continue;
    const version =
      typeof item.version === 'number' && Number.isInteger(item.version) && item.version > 0
        ? item.version
        : 1;
    const appliedAt =
      typeof item.appliedAt === 'number' && Number.isFinite(item.appliedAt) ? item.appliedAt : 0;
    const fields = Array.isArray(item.fields)
      ? item.fields.filter((field): field is string => typeof field === 'string')
      : [];
    const values: Record<string, unknown> = {};
    if (isRecord(item.values)) {
      for (const [key, value] of Object.entries(item.values)) values[key] = value;
    }
    const overrides = Array.isArray(item.overrides)
      ? item.overrides.filter((field): field is string => typeof field === 'string')
      : [];
    applied[packId] = { version, appliedAt, fields, values, overrides };
  }
  return { version: 1, applied };
}

export function readPacksState(repo: SettingsRepository): CapabilityPacksState {
  return sanitizePacksState(repo.getJson<unknown>(CAPABILITY_PACKS_KEY, {}));
}

export function writePacksState(repo: SettingsRepository, state: CapabilityPacksState): void {
  repo.setJson(CAPABILITY_PACKS_KEY, state);
}
