import { strFromU8, unzipSync } from 'fflate';
import type { MemoryWorkspaceRepository } from '@wbfm/database';
import type {
  MemoryWorkspaceNode,
  MemoryWorkspaceWriteInput,
} from '@wbfm/shared/types';
import { MEMORY_WORKSPACE_IMPORT_MAX_FILES } from '@wbfm/shared/constants';
import { ApiError } from '@wbfm/shared/errors';
import { assertZipUncompressedBudget } from '../../../ingestion/office/zip-budget';

/** Markdown zip 导入解压后总体积上限（防压缩炸弹） */
export const MEMORY_WORKSPACE_IMPORT_ZIP_MAX_BYTES = 64 * 1024 * 1024;

/**
 * v5.4 Markdown 导入：单文件或 zip（只取 .md），slug 化后走同一写入服务。
 * 冲突 new 生成 -2/-3 后缀；overwrite 必须显式二次确认。
 */

export interface WorkspaceImportFile {
  name: string;
  bytes: Uint8Array;
}

export interface WorkspaceImportOptions {
  target: 'topics' | 'wiki';
  conflict: 'new' | 'overwrite';
  confirmOverwrite: boolean;
}

export interface WorkspaceImportResult {
  imported: number;
  skipped: number;
  conflicts: string[];
  pages: Array<{ path: string; version: number }>;
}

export interface WorkspaceImportPort {
  repo: MemoryWorkspaceRepository;
  write(input: MemoryWorkspaceWriteInput): MemoryWorkspaceNode;
}

interface MarkdownFile {
  name: string;
  content: string;
}

/** 文件名 → slug：小写、非 [a-z0-9_-] 转 -、去首尾 -、最长 32。 */
export function slugifyWorkspaceFile(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const withoutExt = base.replace(/\.md$/i, '');
  const slug = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || 'import';
}

function collectMarkdown(files: WorkspaceImportFile[]): { items: MarkdownFile[]; skipped: number } {
  const items: MarkdownFile[] = [];
  let skipped = 0;
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      assertZipUncompressedBudget(
        file.bytes,
        MEMORY_WORKSPACE_IMPORT_ZIP_MAX_BYTES,
        'Markdown 压缩包',
      );
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(file.bytes);
      } catch {
        throw new ApiError('WORKSPACE_PATH_INVALID', 'zip 文件无法解析');
      }
      for (const [name, bytes] of Object.entries(entries)) {
        if (name.endsWith('/') || !/\.md$/i.test(name)) {
          skipped += 1;
          continue;
        }
        items.push({ name, content: strFromU8(bytes) });
      }
      continue;
    }
    if (!/\.md$/i.test(file.name)) {
      skipped += 1;
      continue;
    }
    items.push({ name: file.name, content: strFromU8(file.bytes) });
  }
  return { items, skipped };
}

function nextAvailablePath(
  repo: MemoryWorkspaceRepository,
  assistantId: string,
  target: WorkspaceImportOptions['target'],
  slug: string,
): string {
  const build = (suffix: string) =>
    `/memory/${target}/${slug.slice(0, 32 - suffix.length)}${suffix}.md`;
  let path = build('');
  let counter = 2;
  while (repo.findNode(assistantId, path)) {
    // 99 个后缀还不够时继续递增，绝不回落到已存在的路径覆盖旧页面
    if (counter > 999) {
      throw new ApiError(
        'WORKSPACE_LIMIT_EXCEEDED',
        `同名页面过多（${slug}.md），请先清理旧页面再导入`,
      );
    }
    path = build(`-${counter}`);
    counter += 1;
  }
  return path;
}

export function importMarkdownPages(
  assistantId: string,
  files: WorkspaceImportFile[],
  options: WorkspaceImportOptions,
  port: WorkspaceImportPort,
): WorkspaceImportResult {
  const collected = collectMarkdown(files);
  if (collected.items.length === 0) {
    throw new ApiError('WORKSPACE_PATH_INVALID', '没有可导入的 .md 文件');
  }
  let skipped = collected.skipped;
  const items = collected.items.slice(0, MEMORY_WORKSPACE_IMPORT_MAX_FILES);
  skipped += collected.items.length - items.length;

  const planned = items.map((item) => ({
    content: item.content,
    slug: slugifyWorkspaceFile(item.name),
  }));
  const conflicts = planned
    .map((item) => `/memory/${options.target}/${item.slug}.md`)
    .filter((path) => Boolean(port.repo.findNode(assistantId, path)));
  if (conflicts.length > 0 && options.conflict === 'overwrite' && !options.confirmOverwrite) {
    throw new ApiError('WORKSPACE_APPROVAL_REQUIRED', '覆盖同名页面需要二次确认');
  }

  const result: WorkspaceImportResult = {
    imported: 0,
    skipped,
    conflicts,
    pages: [],
  };
  for (const item of planned) {
    const path =
      options.conflict === 'overwrite'
        ? `/memory/${options.target}/${item.slug}.md`
        : nextAvailablePath(port.repo, assistantId, options.target, item.slug);
    const node = port.write({
      assistantId,
      path,
      content: item.content,
      actor: 'user',
    });
    result.imported += 1;
    result.pages.push({ path: node.path, version: node.version });
  }
  port.repo.recordEvent({
    assistantId,
    path: null,
    action: 'workspace_import_markdown',
    actor: 'user',
    after: {
      target: options.target,
      conflict: options.conflict,
      imported: result.imported,
      skipped: result.skipped,
      conflicts: result.conflicts,
    },
  });
  return result;
}
