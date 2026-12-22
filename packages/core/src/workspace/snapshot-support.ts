import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FileSnapshotView, SnapshotCleanupResult } from '@wbfm/shared/schemas';
import type { FileSnapshotRepository, SettingsRepository } from '@wbfm/database';
import type { FileGuard } from './file-guard';

/** 文件快照契约与内容寻址落盘工具（从 snapshot-service.ts 拆出守行数门禁） */
export const KEYS = {
  enabled: 'flows.fileSnapshots.enabled',
  maxBytes: 'flows.fileSnapshots.maxBytes',
  quotaBytes: 'flows.fileSnapshots.quotaBytes',
  retentionDays: 'flows.fileSnapshots.retentionDays',
} as const;

/** 设置页与服务共用的键名（单一来源） */
export const FILE_SNAPSHOT_SETTING_KEYS = KEYS;

export interface SnapshotServiceDeps {
  dataRoot: string;
  guard: FileGuard;
  snapshots: FileSnapshotRepository;
  settings: SettingsRepository;
  now?: () => Date;
}

export interface SnapshotActionContext {
  runId: string;
  workflowId: string;
  nodeId?: string | null;
  toolName: string;
  /** 无人值守触发时超限直接拒绝 */
  unattended?: boolean;
}

export interface SnapshotService {
  beforeWrite(input: SnapshotActionContext & { path: string }): FileSnapshotView | null;
  beforeDelete(input: SnapshotActionContext & { path: string }): FileSnapshotView | null;
  beforeMove(
    input: SnapshotActionContext & { sourcePath: string; targetPath: string },
  ): FileSnapshotView | null;
  afterWrite(input: { snapshotId: string; writtenSha256: string }): void;
  cleanup(options?: { dryRun?: boolean }): SnapshotCleanupResult;
  usage(): { bytes: number; count: number; quotaBytes: number };
}

export function sha256OfBuffer(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function positive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** 内容寻址落盘：同一 sha256 只存一份，先写临时文件再 rename */
export function writeBlob(blobDir: string, sha256: string, content: Buffer): string {
  mkdirSync(blobDir, { recursive: true });
  const relative = sha256;
  const finalPath = join(blobDir, relative);
  if (existsSync(finalPath)) return relative;
  const tempPath = `${finalPath}.${process.pid}.tmp`;
  writeFileSync(tempPath, content);
  renameSync(tempPath, finalPath);
  return relative;
}
