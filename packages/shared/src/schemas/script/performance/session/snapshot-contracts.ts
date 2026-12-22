import type {
  SessionChannel,
  SessionClaim,
  SessionEntry,
  SessionEntryKind,
} from '../session';

export const SESSION_SNAPSHOT_FORMAT = 'wbfm.session-snapshot';
export const SESSION_SNAPSHOT_VERSION = 1;

export const CHANNELS: readonly SessionChannel[] = [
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
export const ENTRY_KINDS: readonly SessionEntryKind[] = ['conflict', 'degraded'];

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

export type SessionSnapshotParseResult =
  | { ok: true; document: SessionSnapshotDocument }
  | { ok: false; errors: string[] };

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
