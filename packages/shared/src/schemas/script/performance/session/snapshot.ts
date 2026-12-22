/**
 * v6.15 M0：演出会话快照契约（导出 / 校验 / 只读回放）。
 *
 * 快照是「当时谁占了什么、为什么被拒」的证据，不是写入口：
 * 导入只允许进入诊断槽位，不允许转成 `SessionIntent` 或调用 writer。
 */

import type { SessionSnapshot } from '../session';
import {
  SESSION_SNAPSHOT_FORMAT,
  SESSION_SNAPSHOT_VERSION,
  type SessionSnapshotDocument,
  type SessionSnapshotMeta,
  type SessionReplay,
  type SessionReplayStep,
} from './snapshot-contracts';

export { SESSION_SNAPSHOT_FORMAT, SESSION_SNAPSHOT_VERSION } from './snapshot-contracts';
export type {
  SessionSnapshotClaim,
  SessionSnapshotDocument,
  SessionSnapshotMeta,
  SessionSnapshotParseResult,
  SessionReplay,
  SessionReplayStep,
} from './snapshot-contracts';
export { parseSessionSnapshot, parseSessionSnapshotJson } from './snapshot-parse';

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
