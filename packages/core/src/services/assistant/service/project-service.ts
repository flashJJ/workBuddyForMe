import { lstatSync, readdirSync, statSync, type Dirent } from 'node:fs';
import { join } from 'node:path';
import { ApiError } from '@wbfm/shared/errors';
import type {
  Project,
  ProjectSummary,
  ProjectWorkingDirectoryEntries,
  ProjectWorkingDirectoryEntry,
  ProjectWorkingDirectoryEntryType,
  ProjectWorkingDirectoryImportResult,
  ProjectWorkingDirectoryStatus,
} from '@wbfm/shared/types';
import type {
  ProjectCreateInput,
  ProjectUpdateInput,
  ProjectWorkingDirectoryImportInput,
} from '@wbfm/shared/schemas';
import {
  createAssistantRepository,
  createConversationRepository,
  createKnowledgeRepository,
  createProjectRepository,
} from '@wbfm/database';
import { isSensitivePath, resolveWorkspacePath } from '../../../governance/workspace';
import { createDocumentService } from '../../knowledge/document-service';
import type { ServiceDeps } from '../../base/deps';
import { importProjectWorkingDirectoryEntries } from './project-working-directory-import';
import { readProjectWorkingDirectoryPreview } from './project-working-directory-preview';

/** v7.46：顶层条目预览上限（先排序后截断，避免大目录阻塞请求） */
export const MAX_WORKING_DIRECTORY_ENTRIES = 100;

const ENTRY_TYPE_ORDER: Record<ProjectWorkingDirectoryEntryType, number> = {
  directory: 0,
  file: 1,
  symlink: 2,
  other: 3,
};

function toEntry(dirent: Dirent, dir: string): ProjectWorkingDirectoryEntry {
  const type: ProjectWorkingDirectoryEntryType = dirent.isSymbolicLink()
    ? 'symlink'
    : dirent.isDirectory()
      ? 'directory'
      : dirent.isFile()
        ? 'file'
        : 'other';
  if (type !== 'file') return { name: dirent.name, type, size: null };
  try {
    // lstat 不跟随符号链接；仅普通文件取字节大小
    return { name: dirent.name, type, size: lstatSync(join(dir, dirent.name)).size };
  } catch {
    return { name: dirent.name, type, size: null };
  }
}

export function createProjectService(deps: ServiceDeps) {
  const { db } = deps;
  const documents = createDocumentService(deps);
  const projects = createProjectRepository(db);
  const assistants = createAssistantRepository(db);
  const knowledgeBases = createKnowledgeRepository(db);
  const conversations = createConversationRepository(db);

  const requireProject = (id: string): Project => {
    const project = projects.findById(id);
    if (!project) throw ApiError.notFound('项目', id);
    return project;
  };

  const validateDefaultAssistant = (assistantId: string | null | undefined): void => {
    if (assistantId && !assistants.findById(assistantId)) {
      throw ApiError.validation(`默认助手不存在：${assistantId}`);
    }
  };

  /** v7.55：绑定知识库写入硬校验（未知 422，与助手一致；去重保序） */
  const validateKnowledgeIds = (ids: readonly string[]): string[] => {
    const unique = [...new Set(ids)];
    for (const id of unique) {
      if (!knowledgeBases.findById(id)) throw ApiError.validation(`绑定的知识库不存在：${id}`);
    }
    return unique;
  };

  /**
   * v7.42：项目工作目录写入校验（仅保存路径，不扫描 / 不授权）。
   * undefined 表示不改；null / 空白表示解绑；其余复用任务工作目录校验并拒绝敏感目录。
   */
  const normalizeWorkingDirectory = (
    value: string | null | undefined,
  ): string | null | undefined => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const raw = value.trim();
    if (!raw) return null;
    const resolved = resolveWorkspacePath(raw);
    if (isSensitivePath(resolved)) {
      throw ApiError.validation('工作目录不能是敏感目录', { code: 'WORKSPACE_INVALID' });
    }
    return resolved;
  };

  /**
   * v7.42 M3：工作目录可用性检查（仅 stat 路径本身；不扫描 / 不读取内容，不授予权限）。
   * 目录移动 / 删除后不阻塞项目读写，只返回不可用原因供 UI 提示。
   */
  const workingDirectoryStatus = (id: string): ProjectWorkingDirectoryStatus => {
    const project = requireProject(id);
    const workingDirectory = project.workingDirectory?.trim() || null;
    if (!workingDirectory) {
      return { workingDirectory: null, available: false, reason: 'unbound' };
    }
    try {
      if (!statSync(workingDirectory).isDirectory()) {
        return { workingDirectory, available: false, reason: 'not_directory' };
      }
      return { workingDirectory, available: true, reason: null };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return {
        workingDirectory,
        available: false,
        reason: code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unreadable',
      };
    }
  };

  /**
   * v7.46：工作目录顶层条目只读预览（仅已绑定目录的直接子项；不递归、不读内容、不跟随符号链接）。
   * 不接收任何路径参数；错误降级为状态字段而非 500。
   */
  const workingDirectoryEntries = (id: string): ProjectWorkingDirectoryEntries => {
    const status = workingDirectoryStatus(id);
    if (!status.workingDirectory || !status.available) {
      return { ...status, entries: [], truncated: false };
    }
    const dir = status.workingDirectory;
    try {
      const entries = readdirSync(dir, { withFileTypes: true })
        .map((dirent) => toEntry(dirent, dir))
        .sort(
          (a, b) =>
            ENTRY_TYPE_ORDER[a.type] - ENTRY_TYPE_ORDER[b.type] || a.name.localeCompare(b.name),
        );
      const truncated = entries.length > MAX_WORKING_DIRECTORY_ENTRIES;
      return {
        ...status,
        entries: truncated ? entries.slice(0, MAX_WORKING_DIRECTORY_ENTRIES) : entries,
        truncated,
      };
    } catch {
      return {
        workingDirectory: dir,
        available: false,
        reason: 'unreadable',
        entries: [],
        truncated: false,
      };
    }
  };

  /**
   * v7.49：工作目录顶层普通文件显式导入项目已绑定知识库。
   * 仅接受显式文件名、项目已绑定且存在的知识库；复用文档登记与后台摄入。
   */
  const importWorkingDirectoryEntries = (
    id: string,
    input: ProjectWorkingDirectoryImportInput,
  ): ProjectWorkingDirectoryImportResult =>
    importProjectWorkingDirectoryEntries({
      project: requireProject(id),
      status: workingDirectoryStatus(id),
      knowledgeBaseId: input.knowledgeBaseId,
      names: input.names,
      knowledgeBaseExists: Boolean(knowledgeBases.findById(input.knowledgeBaseId)),
      documents,
    });

  return {
    list(options: { includeArchived?: boolean } = {}): ProjectSummary[] {
      return projects.listWithStats(options);
    },

    get(id: string): Project {
      return requireProject(id);
    },

    workingDirectoryStatus,

    workingDirectoryEntries,

    importWorkingDirectoryEntries,

    previewWorkingDirectoryFile: (id: string, name: string) =>
      readProjectWorkingDirectoryPreview({ status: workingDirectoryStatus(id), name }),

    create(input: ProjectCreateInput): Project {
      validateDefaultAssistant(input.defaultAssistantId);
      const workingDirectory = normalizeWorkingDirectory(input.workingDirectory) ?? null;
      return projects.create({
        name: input.name.trim(),
        emoji: input.emoji ?? null,
        color: input.color ?? null,
        description: input.description ?? '',
        instructions: input.instructions ?? '',
        defaultAssistantId: input.defaultAssistantId ?? null,
        knowledgeBaseIds: validateKnowledgeIds(input.knowledgeBaseIds ?? []),
        workingDirectory,
        pinned: input.pinned ?? false,
        archivedAt: input.archivedAt ?? null,
      });
    },

    update(id: string, input: ProjectUpdateInput): Project {
      requireProject(id);
      if (input.defaultAssistantId !== undefined) validateDefaultAssistant(input.defaultAssistantId);
      const workingDirectory = normalizeWorkingDirectory(input.workingDirectory);
      const updated = projects.update(id, {
        ...input,
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.knowledgeBaseIds !== undefined ? { knowledgeBaseIds: validateKnowledgeIds(input.knowledgeBaseIds) } : {}),
        ...(workingDirectory !== undefined ? { workingDirectory } : {}),
      });
      if (!updated) throw ApiError.notFound('项目', id);
      return updated;
    },

    /** 删除项目：只解绑会话到未分组，不删除会话 / 消息 */
    remove(id: string): { id: string; unbound: number } {
      requireProject(id);
      const result = projects.remove(id);
      if (!result.deleted) throw ApiError.notFound('项目', id);
      return { id, unbound: result.unbound };
    },

    /** v7.41：未分组工作会话候选统计（显式批量归入项目前的确认信息） */
    historyCandidates(id: string): { total: number; byAssistant: Array<{ assistantId: string; count: number }> } {
      requireProject(id);
      const byAssistant = conversations.countUngroupedWorkByAssistant();
      return { total: byAssistant.reduce((sum, row) => sum + row.count, 0), byAssistant };
    },

    /** v7.41：批量归入历史会话（仅未分组、未归档工作会话；不覆盖已归属；不触碰私聊） */
    assignHistory(
      id: string,
      input: { assistantId?: string | null },
    ): { projectId: string; moved: number } {
      requireProject(id);
      if (input.assistantId && !assistants.findById(input.assistantId)) {
        throw ApiError.validation(`助手不存在：${input.assistantId}`);
      }
      const moved = conversations.assignUngroupedToProject(id, input.assistantId ?? null);
      return { projectId: id, moved };
    },
  };
}

export type ProjectService = ReturnType<typeof createProjectService>;
