import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApiError } from '@wbfm/shared/errors';
import {
  ALLOWED_TEXT_PREVIEW_EXTENSIONS,
  MAX_WORKING_DIRECTORY_PREVIEW_BYTES,
} from '@wbfm/shared/constants';
import type {
  ProjectWorkingDirectoryPreviewFailureCode,
  ProjectWorkingDirectoryPreviewResult,
  ProjectWorkingDirectoryStatus,
} from '@wbfm/shared/types';
import { isValidWorkingDirectoryFileName } from './project-working-directory-import';

export interface PreviewWorkingDirectoryFileInput {
  directory: string;
  name: string;
}

export interface ReadProjectWorkingDirectoryPreviewInput {
  status: ProjectWorkingDirectoryStatus;
  name: string;
}

const fail = (
  name: string,
  code: ProjectWorkingDirectoryPreviewFailureCode,
  reason: string,
  size: number | null = null,
): ProjectWorkingDirectoryPreviewResult => ({
  name,
  available: false,
  code,
  reason,
  size,
  content: null,
});

function isPreviewableTextName(name: string): boolean {
  const lower = name.toLowerCase();
  return ALLOWED_TEXT_PREVIEW_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * v7.50：工作目录顶层文本文件只读预览。
 * 只匹配已绑定目录的精确顶层普通文件：不递归、不接受子路径、不跟随符号链接；
 * 文件级失败返回 available=false + code（不抛 500）；不修改任何文件或数据库。
 */
export function previewWorkingDirectoryFile({
  directory,
  name,
}: PreviewWorkingDirectoryFileInput): ProjectWorkingDirectoryPreviewResult {
  if (!isValidWorkingDirectoryFileName(name)) {
    throw ApiError.validation('只能预览工作目录顶层的普通文件名（不允许路径分隔符）', {
      code: 'WORKSPACE_PREVIEW_INVALID',
    });
  }
  let dirents;
  try {
    dirents = readdirSync(directory, { withFileTypes: true });
  } catch {
    throw ApiError.validation('工作目录不可用，无法预览');
  }
  const dirent = dirents.find((entry) => entry.name === name);
  if (!dirent) return fail(name, 'not_found', '文件不存在或已移动');
  if (dirent.isSymbolicLink()) return fail(name, 'symlink', '符号链接不支持预览');
  if (!dirent.isFile()) return fail(name, 'not_file', '仅支持预览顶层普通文件');
  let size: number;
  try {
    const stat = lstatSync(join(directory, name));
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return fail(name, 'not_file', '仅支持预览顶层普通文件');
    }
    size = stat.size;
  } catch {
    return fail(name, 'failed', '无法读取文件信息');
  }
  if (!isPreviewableTextName(name)) {
    return fail(name, 'unsupported_type', '仅支持预览文本文件', size);
  }
  if (size > MAX_WORKING_DIRECTORY_PREVIEW_BYTES) {
    return fail(name, 'too_large', '文件超过 128KB 预览上限', size);
  }
  let raw: Buffer;
  try {
    raw = readFileSync(join(directory, name));
  } catch {
    return fail(name, 'failed', '无法读取文件内容', size);
  }
  if (raw.includes(0)) {
    return fail(name, 'not_text', '文件不是可预览的 UTF-8 文本', size);
  }
  let content: string;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return fail(name, 'not_text', '文件不是可预览的 UTF-8 文本', size);
  }
  return { name, available: true, code: null, reason: null, size, content };
}

/** v7.50：项目级包装——校验工作目录可用后读取顶层文本预览 */
export function readProjectWorkingDirectoryPreview({
  status,
  name,
}: ReadProjectWorkingDirectoryPreviewInput): ProjectWorkingDirectoryPreviewResult {
  if (!status.workingDirectory || !status.available) {
    throw ApiError.validation('工作目录不可用，无法预览');
  }
  return previewWorkingDirectoryFile({ directory: status.workingDirectory, name });
}
