'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Project, ProjectSummary } from '@wbfm/shared/types';
import type { ProjectCreateInput, ProjectUpdateInput } from '@wbfm/shared/schemas';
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
  };
}
