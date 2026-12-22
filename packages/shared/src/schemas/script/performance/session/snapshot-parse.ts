import type { SessionChannel, SessionEntry, SessionEntryKind } from '../session';
import {
  CHANNELS,
  ENTRY_KINDS,
  SESSION_SNAPSHOT_FORMAT,
  SESSION_SNAPSHOT_VERSION,
  type SessionSnapshotClaim,
  type SessionSnapshotParseResult,
} from './snapshot-contracts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parseClaim(
  value: unknown,
  index: number,
  errors: string[],
): SessionSnapshotClaim | null {
  if (!isRecord(value)) {
    errors.push(`snapshot:claim:${index}`);
    return null;
  }
  const fail = (field: string): null => {
    errors.push(`snapshot:claim:${index}:${field}`);
    return null;
  };
  if (typeof value.key !== 'string' || value.key.length === 0) return fail('key');
  if (typeof value.owner !== 'string' || value.owner.length === 0) return fail('owner');
  if (!isCount(value.priority)) return fail('priority');
  if (!isCount(value.at)) return fail('at');
  if (typeof value.intentId !== 'string' || value.intentId.length === 0) return fail('intentId');
  const regions =
    value.regions === undefined
      ? undefined
      : Array.isArray(value.regions) && value.regions.every((item) => typeof item === 'string')
        ? [...(value.regions as string[])]
        : fail('regions');
  if (regions === null) return null;
  const claim: SessionSnapshotClaim = {
    key: value.key,
    owner: value.owner,
    priority: value.priority,
    at: value.at,
    intentId: value.intentId,
    ...(regions ? { regions } : {}),
    ...(value.payload === undefined ? {} : { payload: value.payload }),
  };
  return claim;
}

function parseEntry(value: unknown, index: number, errors: string[]): SessionEntry | null {
  if (!isRecord(value)) {
    errors.push(`snapshot:entry:${index}`);
    return null;
  }
  const fail = (field: string): null => {
    errors.push(`snapshot:entry:${index}:${field}`);
    return null;
  };
  if (!ENTRY_KINDS.includes(value.kind as SessionEntryKind)) return fail('kind');
  if (!CHANNELS.includes(value.channel as SessionChannel)) return fail('channel');
  if (typeof value.owner !== 'string' || value.owner.length === 0) return fail('owner');
  if (!isCount(value.at)) return fail('at');
  if (typeof value.reason !== 'string' || value.reason.length === 0) return fail('reason');
  if (value.other !== undefined && typeof value.other !== 'string') return fail('other');
  if (value.region !== undefined && typeof value.region !== 'string') return fail('region');
  return {
    kind: value.kind as SessionEntryKind,
    channel: value.channel as SessionChannel,
    owner: value.owner,
    at: value.at,
    reason: value.reason,
    ...(typeof value.other === 'string' ? { other: value.other } : {}),
    ...(typeof value.region === 'string' ? { region: value.region } : {}),
  };
}

/** 逐字段校验；错误按 `snapshot:*` 汇总，不抛异常 */
export function parseSessionSnapshot(value: unknown): SessionSnapshotParseResult {
  if (!isRecord(value)) return { ok: false, errors: ['snapshot:not-object'] };
  const errors: string[] = [];

  if (value.format !== SESSION_SNAPSHOT_FORMAT) errors.push('snapshot:format');
  if (value.version !== SESSION_SNAPSHOT_VERSION) errors.push('snapshot:version');
  const exportedAt =
    typeof value.exportedAt === 'string' && value.exportedAt.length > 0 ? value.exportedAt : null;
  if (!exportedAt) errors.push('snapshot:exportedAt');
  const contentVersion = typeof value.contentVersion === 'string' ? value.contentVersion : null;
  if (contentVersion === null) errors.push('snapshot:contentVersion');

  let sceneId: string | null = null;
  if (value.sceneId !== null && typeof value.sceneId !== 'string') {
    errors.push('snapshot:sceneId');
  } else {
    sceneId = value.sceneId;
  }

  const applied = isCount(value.applied) ? value.applied : null;
  if (applied === null) errors.push('snapshot:applied');
  const rejected = isCount(value.rejected) ? value.rejected : null;
  if (rejected === null) errors.push('snapshot:rejected');

  const claims: SessionSnapshotClaim[] = [];
  if (!Array.isArray(value.claims)) {
    errors.push('snapshot:claims');
  } else {
    value.claims.forEach((item, index) => {
      const claim = parseClaim(item, index, errors);
      if (claim) claims.push(claim);
    });
  }

  const entries: SessionEntry[] = [];
  if (!Array.isArray(value.entries)) {
    errors.push('snapshot:entries');
  } else {
    value.entries.forEach((item, index) => {
      const entry = parseEntry(item, index, errors);
      if (entry) entries.push(entry);
    });
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    document: {
      format: SESSION_SNAPSHOT_FORMAT,
      version: SESSION_SNAPSHOT_VERSION,
      exportedAt: exportedAt as string,
      contentVersion: contentVersion as string,
      sceneId,
      applied: applied as number,
      rejected: rejected as number,
      claims,
      entries,
    },
  };
}

/** 解析 JSON 文本：语法错误记 `snapshot:json`，其余走结构校验 */
export function parseSessionSnapshotJson(text: string): SessionSnapshotParseResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // 快照来自用户粘贴/文件，语法错误属于可预期输入，按错误码返回
    return { ok: false, errors: ['snapshot:json'] };
  }
  return parseSessionSnapshot(value);
}
