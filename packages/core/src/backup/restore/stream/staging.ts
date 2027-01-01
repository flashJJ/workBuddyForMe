/**
 * v7.70 REL-06：恢复附件 staging。
 * 解压阶段先写入数据根下的临时目录（与最终 attachments 目录同盘，可 rename），
 * 完整解压并通过 schema/安全校验后再提升到 attachments；失败时只清理 staging，
 * 不把未完成/未认证明文留在用户数据目录。
 */
import fs from 'node:fs';
import path from 'node:path';
import { getDataRoot } from '@wbfm/config';
import { assertSafeAttachmentName } from '../../portability/restore-post-write';

export interface StagedAttachment {
  /** 归档条目名：attachments/<storagePath> */
  name: string;
  size: number;
  /** 流式解压后的临时文件；预检丢弃附件正文时为 undefined */
  stagedPath?: string;
}

/** 启动/新建恢复 staging 时回收超过 24 小时的异常残留（正常收尾会即时清理） */
const STALE_STAGING_MS = 24 * 60 * 60 * 1000;

function sweepStaleStagingDirs(base: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(base, { withFileTypes: true });
  } catch {
    return;
  }
  const cutoff = Date.now() - STALE_STAGING_MS;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('run-')) continue;
    const dir = path.join(base, entry.name);
    try {
      if (fs.statSync(dir).mtimeMs < cutoff) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* 并发恢复/权限问题不阻断本次恢复 */
    }
  }
}

/** 在数据根下创建本次恢复的 staging 目录（与 attachments 同文件系统） */
export function createRestoreStagingDir(): string {
  const base = path.join(getDataRoot(), '.restore-staging');
  fs.mkdirSync(base, { recursive: true });
  sweepStaleStagingDirs(base);
  return fs.mkdtempSync(path.join(base, 'run-'));
}

/** 将已完整解压的附件 staging 文件提升到最终 attachments 目录（事务前调用） */
export function commitStagedAttachments(entries: StagedAttachment[]): void {
  const pending = entries.filter((entry) => entry.stagedPath);
  if (pending.length === 0) return;
  const attDir = path.join(getDataRoot(), 'attachments');
  fs.mkdirSync(attDir, { recursive: true });
  const seen = new Set<string>();
  for (const entry of pending) {
    if (seen.has(entry.name)) continue;
    seen.add(entry.name);
    const destPath = path.join(attDir, assertSafeAttachmentName(entry.name));
    const srcPath = entry.stagedPath!;
    try {
      fs.renameSync(srcPath, destPath);
    } catch (error) {
      // 跨卷时退化为 copy+unlink；正常路径 staging 与 attachments 同盘，只做 rename。
      if ((error as NodeJS.ErrnoException).code === 'EXDEV') {
        fs.copyFileSync(srcPath, destPath);
        fs.rmSync(srcPath, { force: true });
        continue;
      }
      throw error;
    }
  }
}

/** 清理本次 staging 目录；父目录为空时一并回收（不留 .restore-staging 空壳） */
export function removeRestoreStagingDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    fs.rmdirSync(path.dirname(dir));
  } catch {
    /* 其他并发恢复仍占用父目录，或目录已被清理 */
  }
}
