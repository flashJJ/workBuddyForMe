import type { MemoryWorkspaceRepository } from '@wbfm/database';
import type {
  MemoryWorkspaceNode,
  MemoryWorkspaceWriteInput,
} from '@wbfm/shared/types';
import type { ServiceDeps } from '../../../services/base/deps';
import { parseWorkspacePath } from '../workspace-path';
import { readMemoryWorkspaceSettings } from '../workspace-settings';
import { buildWorkspaceDiff } from './workspace-write-limits';
import {
  importMarkdownPages,
  type WorkspaceImportFile,
  type WorkspaceImportOptions,
} from './workspace-import';
import { pruneWorkspaceRetention } from './workspace-retention';

/** v5.4 工作区读写边界动作：diff、Markdown 导入、启动保留裁剪。 */

interface WorkspaceIoPort {
  write(input: MemoryWorkspaceWriteInput): MemoryWorkspaceNode;
}

export function createWorkspaceIoActions(
  deps: Pick<ServiceDeps, 'db'>,
  repo: MemoryWorkspaceRepository,
  port: WorkspaceIoPort,
) {
  function diff(assistantId: string, rawPath: string, from: number, to?: number) {
    const path = parseWorkspacePath(rawPath);
    return buildWorkspaceDiff(repo, assistantId, path, from, to);
  }

  function importMarkdown(
    assistantId: string,
    files: WorkspaceImportFile[],
    options: WorkspaceImportOptions,
  ) {
    // 整批导入包进单事务：任一页触及配额/写入失败时回滚全部页面与事件，重试不产生重复副本
    return deps.db.transaction(() =>
      importMarkdownPages(assistantId, files, options, { repo, write: port.write }),
    )();
  }

  function pruneRetention(assistantId: string): number {
    const settings = readMemoryWorkspaceSettings(deps);
    return pruneWorkspaceRetention(repo, assistantId, settings.revisionRetention);
  }

  return { diff, importMarkdown, pruneRetention };
}
