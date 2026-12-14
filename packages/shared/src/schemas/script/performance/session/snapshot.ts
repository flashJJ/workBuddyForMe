/**
 * v6.15 M0：演出会话快照契约（导出 / 校验 / 只读回放）。
 *
 * 快照是「当时谁占了什么、为什么被拒」的证据，不是写入口：
 * 导入只允许进入诊断槽位，不允许转成 `SessionIntent` 或调用 writer。
 */

import type {
  SessionChannel,
  SessionClaim,
  SessionEntry,
  SessionEntryKind,
  SessionSnapshot,
} from '../session';

export const SESSION_SNAPSHOT_FORMAT = 'wbfm.session-snapshot';
export const SESSION_SNAPSHOT_VERSION = 1;

const CHANNELS: readonly SessionChannel[] = [
  'body',
  'scene',
  'prop',
  'scale',
  'camera',
  'audio',
  'cast',
  'face',
  'subtitle',
  'gaze',
  'lighting',
  'root-local',
];
const ENTRY_KINDS: readonly SessionEntryKind[] = ['conflict', 'degraded'];

export interface SessionSnapshotClaim extends SessionClaim {
  /** `body:<region>` 或资源键（scene:<slot> / camera ...） */
  key: string;
}

export interface SessionSnapshotDocument {
  format: string;
  version: number;
  /** ISO 时间戳 */
  exportedAt: string;
  /** 导出时已加载的内容版本（道具包 + 场景包） */
  contentVersion: string;
  sceneId: string | null;
  applied: number;
  rejected: number;
  claims: SessionSnapshotClaim[];
  entries: SessionEntry[];
}

export interface SessionSnapshotMeta {
  contentVersion: string;
  /** 固定导出时间（测试用）；缺省取当前时间 */
  exportedAt?: string;
}

/** 只读快照 → 可序列化文档（深拷贝，避免面板持有会话内部引用） */
export function serializeSessionSnapshot(
  snapshot: SessionSnapshot,
  meta: SessionSnapshotMeta,
): SessionSnapshotDocument {
  return {
    format: SESSION_SNAPSHOT_FORMAT,
    version: SESSION_SNAPSHOT_VERSION,
    exportedAt: meta.exportedAt ?? new Date().toISOString(),
    contentVersion: meta.contentVersion,
    sceneId: snapshot.sceneId,
    applied: snapshot.applied,
    rejected: snapshot.rejected,
    claims: snapshot.claims.map((claim) => ({
      key: claim.key,
      owner: claim.owner,
      priority: claim.priority,
      at: claim.at,
      intentId: claim.intentId,
      ...(claim.regions ? { regions: [...claim.regions] } : {}),
      ...(claim.payload === undefined ? {} : { payload: claim.payload }),
    })),
    entries: snapshot.entries.map((entry) => ({ ...entry })),
  };
}

export function sessionSnapshotToJson(document: SessionSnapshotDocument): string {
  return JSON.stringify(document, null, 2);
}

export type SessionSnapshotParseResult =
  | { ok: true; document: SessionSnapshotDocument }
  | { ok: false; errors: string[] };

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

export interface SessionReplayStep extends SessionEntry {
  /** 从 1 开始的裁决序号 */
  index: number;
}

export interface SessionReplay {
  sceneId: string | null;
  contentVersion: string;
  exportedAt: string;
  applied: number;
  rejected: number;
  claims: readonly SessionSnapshotClaim[];
  steps: readonly SessionReplayStep[];
  conflicts: number;
  degraded: number;
}

/** 纯函数：把导入文档投影成「逐步裁决」，不接触会话状态与 writer */
export function replaySessionSnapshot(document: SessionSnapshotDocument): SessionReplay {
  const steps: SessionReplayStep[] = document.entries.map((entry, index) => ({
    index: index + 1,
    ...entry,
  }));
  return {
    sceneId: document.sceneId,
    contentVersion: document.contentVersion,
    exportedAt: document.exportedAt,
    applied: document.applied,
    rejected: document.rejected,
    claims: document.claims,
    steps,
    conflicts: steps.filter((step) => step.kind === 'conflict').length,
    degraded: steps.filter((step) => step.kind === 'degraded').length,
  };
}
