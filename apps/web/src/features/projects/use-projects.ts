'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  Project,
  ProjectBatchSuggestionResult,
  ProjectSuggestion,
  ProjectSummary,
  ProjectWorkingDirectoryEntries,
  ProjectWorkingDirectoryImportResult,
  ProjectWorkingDirectoryPreviewResult,
  ProjectWorkingDirectoryStatus,
} from '@wbfm/shared/types';
import type {
  ProjectCreateInput,
  ProjectUpdateInput,
  ProjectWorkingDirectoryImportInput,
} from '@wbfm/shared/schemas';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

/** v7.40：项目列表（摘要含会话数与最近消息时间；默认不含归档） */
export function useProjects(options: { includeArchived?: boolean; enabled?: boolean } = {}) {
  const { includeArchived = false, enabled = true } = options;
  const path = includeArchived ? `${API.projects}?includeArchived=1` : API.projects;
  return useVisibleQuery({
    queryKey: [...QUERY_KEYS.projects, includeArchived ? 'with-archived' : 'active'],
    queryFn: () => apiGet<ProjectSummary[]>(path),
    enabled,
  });
}

export interface ProjectHistoryCandidates {
  total: number;
  byAssistant: Array<{ assistantId: string; count: number }>;
}

/** v7.41：项目可归入的未分组工作会话候选统计（按助手分布） */
export function useProjectHistoryCandidates(projectId: string | null, enabled = true) {
  return useVisibleQuery({
    queryKey: [...QUERY_KEYS.projects, 'history-candidates', projectId ?? ''],
    queryFn: () => apiGet<ProjectHistoryCandidates>(API.projectAssignConversations(projectId!)),
    enabled: Boolean(projectId) && enabled,
  });
}

/** v7.42 M3：项目工作目录可用性（只读 stat；未绑定 / 目录不存在 / 非目录 / 无法访问） */
export function useProjectWorkingDirectoryStatus(projectId: string | null, enabled = true) {
  return useVisibleQuery({
    queryKey: [...QUERY_KEYS.projects, 'working-directory', projectId ?? ''],
    queryFn: () =>
      apiGet<ProjectWorkingDirectoryStatus>(API.projectWorkingDirectory(projectId!)),
    enabled: Boolean(projectId) && enabled,
  });
}

/** v7.46：项目工作目录顶层条目只读预览（仅直接子项；不递归 / 不读内容 / 不授权） */
export function useProjectWorkingDirectoryEntries(projectId: string | null, enabled = true) {
  return useVisibleQuery({
    queryKey: [...QUERY_KEYS.projects, 'working-directory-entries', projectId ?? ''],
    queryFn: () =>
      apiGet<ProjectWorkingDirectoryEntries>(API.projectWorkingDirectoryEntries(projectId!)),
    enabled: Boolean(projectId) && enabled,
  });
}

/** v7.50：项目工作目录顶层文本文件只读预览（显式点击才请求；不修改文件 / 不写库） */
export function useProjectWorkingDirectoryPreview(
  projectId: string | null,
  name: string | null,
  enabled = true,
) {
  return useVisibleQuery({
    queryKey: [...QUERY_KEYS.projects, 'working-directory-preview', projectId ?? '', name ?? ''],
    queryFn: () =>
      apiGet<ProjectWorkingDirectoryPreviewResult>(
        API.projectWorkingDirectoryPreview(projectId!, name!),
      ),
    enabled: Boolean(projectId && name) && enabled,
  });
}

/** v7.49：项目工作目录显式勾选导入知识库（仅显式顶层普通文件；成功后失效文档与知识库查询） */
export function useProjectWorkingDirectoryImport(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectWorkingDirectoryImportInput) =>
      apiPost<ProjectWorkingDirectoryImportResult>(
        API.projectWorkingDirectoryImport(projectId),
        input,
      ),
    onSuccess: (_data, input) => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.documents(input.knowledgeBaseId) });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.knowledgeBases });
    },
  });
}

/** v7.43：未分组工作会话的项目归类只读建议（POST，不写归属、不落库） */
export function useProjectSuggestion() {
  return useMutation({
    mutationFn: (conversationId: string) =>
      apiPost<{ suggestion: ProjectSuggestion }>(
        API.conversationSuggestProject(conversationId),
        {},
      ),
  });
}

/** v7.47：未分组工作会话批量只读建议清单（POST，不写归属、不落库） */
export function useProjectBatchSuggestion() {
  return useMutation({
    mutationFn: () =>
      apiPost<ProjectBatchSuggestionResult>(API.conversationsSuggestProjectBatch, {}),
  });
}

/** v7.40：项目变更（创建 / 更新 / 删除）；成功后失效项目与会话查询（移动/归档影响统计） */
export function useProjectMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.projects });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.conversations });
  };
  return {
    create: useMutation({
      mutationFn: (body: ProjectCreateInput) => apiPost<Project>(API.projects, body),
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({ id, patch }: { id: string; patch: ProjectUpdateInput }) =>
        apiPatch<Project>(API.project(id), patch),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        apiDelete<{ id: string; unbound: number }>(API.project(id)),
      onSuccess: invalidate,
    }),
    /** v7.41：显式批量归入历史未分组工作会话；成功后失效项目与会话查询 */
    assignHistory: useMutation({
      mutationFn: ({ id, assistantId }: { id: string; assistantId?: string | null }) =>
        apiPost<{ projectId: string; moved: number }>(API.projectAssignConversations(id), {
          ...(assistantId ? { assistantId } : {}),
        }),
      onSuccess: invalidate,
    }),
  };
}
