import { lstatSync, readdirSync, readFileSync, type Dirent } from 'node:fs';
import { join } from 'node:path';
import { ApiError } from '@wbfm/shared/errors';
import {
  ALLOWED_DOC_EXTENSIONS,
  MAX_WORKING_DIRECTORY_IMPORT_BYTES,
  MAX_WORKING_DIRECTORY_IMPORT_FILES,
} from '@wbfm/shared/constants';
import type {
  Project,
  ProjectWorkingDirectoryImportFailureCode,
  ProjectWorkingDirectoryImportItem,
  ProjectWorkingDirectoryImportResult,
  ProjectWorkingDirectoryStatus,
} from '@wbfm/shared/types';
import type { DocumentService } from '../../knowledge/document-service';

export interface ImportWorkingDirectoryFilesInput {
  directory: string;
  names: readonly string[];
  knowledgeBaseId: string;
  documents: DocumentService;
}

export interface ImportProjectWorkingDirectoryEntriesInput {
  project: Project;
  status: ProjectWorkingDirectoryStatus;
  knowledgeBaseId: string;
  names: readonly string[];
  knowledgeBaseExists: boolean;
  documents: DocumentService;
}

/** v7.49：项目级校验（已绑定且存在的知识库 + 可用工作目录）后执行显式导入 */
export function importProjectWorkingDirectoryEntries({
  project,
  status,
  knowledgeBaseId,
  names,
  knowledgeBaseExists,
  documents,
}: ImportProjectWorkingDirectoryEntriesInput): ProjectWorkingDirectoryImportResult {
  if (!project.knowledgeBaseIds.includes(knowledgeBaseId)) {
    throw ApiError.validation('只能导入到当前项目已绑定的知识库');
  }
  if (!knowledgeBaseExists) {
    throw ApiError.notFound('知识库', knowledgeBaseId);
  }
  if (!status.workingDirectory || !status.available) {
    throw ApiError.validation('工作目录不可用，无法导入');
  }
  return importWorkingDirectoryFiles({
    directory: status.workingDirectory,
    names,
    knowledgeBaseId,
    documents,
  });
}

/** v7.49：只接受顶层普通文件名（拒绝路径分隔符 / 点段 / 超长） */
export function isValidWorkingDirectoryImportName(name: string): boolean {
  if (!name || name.length > 255) return false;
  if (name === '.' || name === '..') return false;
  return !/[\\/\0]/.test(name);
}

function isSupportedDocumentName(name: string): boolean {
  const lower = name.toLowerCase();
  return ALLOWED_DOC_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

const fail = (
  name: string,
  code: ProjectWorkingDirectoryImportFailureCode,
  reason: string,
): ProjectWorkingDirectoryImportItem => ({
  name,
  status: 'failed',
  documentId: null,
  code,
  reason,
});

function importOne(
  name: string,
  dirent: Dirent | undefined,
  directory: string,
  knowledgeBaseId: string,
  documents: DocumentService,
): ProjectWorkingDirectoryImportItem {
  if (!dirent) return fail(name, 'not_found', '文件不存在或已移动');
  if (dirent.isSymbolicLink()) return fail(name, 'symlink', '符号链接不支持导入');
  if (!dirent.isFile()) return fail(name, 'not_file', '仅支持导入顶层普通文件');
  let size: number;
  try {
    const stat = lstatSync(join(directory, name));
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return fail(name, 'not_file', '仅支持导入顶层普通文件');
    }
    size = stat.size;
  } catch {
    return fail(name, 'failed', '无法读取文件信息');
  }
  if (size === 0) return fail(name, 'empty', '文件内容为空');
  if (size > MAX_WORKING_DIRECTORY_IMPORT_BYTES) {
    return fail(name, 'too_large', '文件超过 20MB 上限');
  }
  if (!isSupportedDocumentName(name)) {
    return fail(name, 'unsupported_type', '不支持的文件类型');
  }
  let buffer: Uint8Array;
  try {
    buffer = new Uint8Array(readFileSync(join(directory, name)));
  } catch {
    return fail(name, 'failed', '无法读取文件内容');
  }
  let document;
  try {
    document = documents.upload(knowledgeBaseId, { filename: name, buffer });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'CONFLICT') {
      return fail(name, 'duplicate', error.message);
    }
    return fail(name, 'failed', error instanceof Error ? error.message : '导入失败');
  }
  void documents.ingest(document.id, buffer).catch((error: unknown) => {
    console.error(`[working-directory-import] 文档 ${document.id} 摄入异常：`, error);
  });
  return { name, status: 'queued', documentId: document.id, code: null, reason: null };
}

/**
 * v7.49：工作目录显式导入知识库。
 * 只处理调用方显式列出的顶层普通文件：不递归、不扫描未列出文件、不跟随符号链接；
 * 逐文件返回结果，单项失败不中断整批；成功后复用既有文档登记与后台摄入。
 */
export function importWorkingDirectoryFiles({
  directory,
  names,
  knowledgeBaseId,
  documents,
}: ImportWorkingDirectoryFilesInput): ProjectWorkingDirectoryImportResult {
  const unique = [...new Set(names)];
  if (unique.length === 0) throw ApiError.validation('至少选择一个文件');
  if (unique.length > MAX_WORKING_DIRECTORY_IMPORT_FILES) {
    throw ApiError.validation(`单次最多导入 ${MAX_WORKING_DIRECTORY_IMPORT_FILES} 个文件`);
  }
  if (unique.some((name) => !isValidWorkingDirectoryImportName(name))) {
    throw ApiError.validation('只能导入工作目录顶层的普通文件名（不允许路径分隔符）', {
      code: 'WORKSPACE_IMPORT_INVALID',
    });
  }
  let dirents: Dirent[];
  try {
    dirents = readdirSync(directory, { withFileTypes: true });
  } catch {
    throw ApiError.validation('工作目录不可用，无法导入');
  }
  const entries = new Map(dirents.map((dirent) => [dirent.name, dirent]));
  const items = unique.map((name) =>
    importOne(name, entries.get(name), directory, knowledgeBaseId, documents),
  );
  const imported = items.filter((item) => item.status === 'queued').length;
  return { knowledgeBaseId, items, imported, failed: items.length - imported };
}
