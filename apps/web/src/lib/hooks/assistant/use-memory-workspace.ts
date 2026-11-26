'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import type {
  MemoryChangeEntry,
  MemoryDreamSummary,
  MemoryLifecycleStats,
  MemoryWorkspaceDiff,
  MemoryWorkspaceEvent,
  MemoryWorkspaceNode,
  MemoryWorkspaceReview,
  MemoryWorkspaceRevision,
  MemoryWorkspaceTreeEntry,
} from '@wbfm/shared/types';
import type { WorkspaceImportResult } from '@wbfm/core';
import { apiGet, apiPost, apiPut, apiUpload } from '@/lib/api/client';
import { downloadApiFile } from '@/lib/api/download';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

/** v5.3：记忆工作区查询与变更（页面/版本/复核/摘要/撤销/导出）。 */

export interface WorkspaceDigest {
  assistantId: string;
  since: string;
  counts: Record<string, number>;
  pendingReviews: MemoryWorkspaceReview[];
  lastDream: MemoryDreamSummary | null;
}

function withAssistant(path: string, assistantId: string): string {
  return `${path}?assistantId=${encodeURIComponent(assistantId)}`;
}

export function useWorkspaceTree(assistantId: string | null) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.memoryWorkspaceTree(assistantId ?? ''),
    queryFn: () => apiGet<MemoryWorkspaceTreeEntry[]>(withAssistant(API.memoryWorkspaceTree, assistantId!)),
    enabled: Boolean(assistantId),
  });
}

export function useWorkspacePage(assistantId: string | null, path: string | null) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.memoryWorkspacePage(assistantId ?? '', path ?? ''),
    queryFn: () =>
      apiGet<MemoryWorkspaceNode>(
        `${withAssistant(API.memoryWorkspacePage, assistantId!)}&path=${encodeURIComponent(path!)}`,
      ),
    enabled: Boolean(assistantId && path),
  });
}

export function useWorkspaceHistory(assistantId: string | null, path: string | null) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.memoryWorkspaceHistory(assistantId ?? '', path ?? ''),
    queryFn: () =>
      apiGet<MemoryWorkspaceRevision[]>(
        `${withAssistant(API.memoryWorkspaceHistory, assistantId!)}&path=${encodeURIComponent(path!)}`,
      ),
    enabled: Boolean(assistantId && path),
  });
}

/** v5.4：单页两版本 diff（from/to 均给定时才请求） */
export function useWorkspaceDiff(
  assistantId: string | null,
  path: string | null,
  from: number | null,
  to: number | null,
) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.memoryWorkspaceDiff(assistantId ?? '', path ?? '', from ?? 0, to ?? 0),
    queryFn: () =>
      apiGet<MemoryWorkspaceDiff>(
        `${withAssistant(API.memoryWorkspaceDiff, assistantId!)}&path=${encodeURIComponent(path!)}&from=${from}&to=${to}`,
      ),
    enabled: Boolean(assistantId && path && from && to),
  });
}

export function useWorkspaceReviews(assistantId: string | null) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.memoryWorkspaceReviews(assistantId ?? ''),
    queryFn: () => apiGet<MemoryWorkspaceReview[]>(withAssistant(API.memoryWorkspaceReviews, assistantId!)),
    enabled: Boolean(assistantId),
  });
}

export function useWorkspaceDigest(assistantId: string | null) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.memoryWorkspaceDigest(assistantId ?? ''),
    queryFn: () => apiGet<WorkspaceDigest>(withAssistant(API.memoryWorkspaceDigest, assistantId!)),
    enabled: Boolean(assistantId),
  });
}

export function useWorkspaceStats(assistantId: string | null) {
  return useVisibleQuery({
    queryKey: [...QUERY_KEYS.memoryStats, assistantId ?? ''] as const,
    queryFn: () =>
      apiGet<MemoryLifecycleStats>(withAssistant(API.memoryStats, assistantId!)),
    enabled: Boolean(assistantId),
  });
}

export function useWorkspaceEvents(assistantId: string | null, limit = 20) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.memoryWorkspaceEvents(assistantId ?? ''),
    queryFn: () =>
      apiGet<MemoryWorkspaceEvent[]>(
        `${withAssistant(API.memoryWorkspaceEvents, assistantId!)}&limit=${limit}`,
      ),
    enabled: Boolean(assistantId),
  });
}

/** v5.5：记忆 + 工作区变更追溯（时间倒序，按助手隔离） */
export function useMemoryChanges(
  assistantId: string | null,
  options: { since?: string; limit?: number; source?: 'all' | 'memory' | 'workspace' } = {},
) {
  const since = options.since ?? '';
  const limit = options.limit ?? 50;
  const source = options.source ?? 'all';
  return useVisibleQuery({
    queryKey: QUERY_KEYS.memoryChanges(assistantId ?? '', since, limit, source),
    queryFn: () => {
      const params = new URLSearchParams({
        assistantId: assistantId!,
        limit: String(limit),
        source,
      });
      if (since) params.set('since', since);
      return apiGet<MemoryChangeEntry[]>(`${API.memoryChanges}?${params.toString()}`);
    },
    enabled: Boolean(assistantId),
  });
}

export function useWorkspaceMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['memories', 'workspace'] });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.memoryStats });
  };

  return {
    savePage: useMutation({
      mutationFn: (input: {
        assistantId: string;
        path: string;
        content: string;
        expectedVersion?: number;
      }) =>
        apiPut<MemoryWorkspaceNode>(withAssistant(API.memoryWorkspacePage, input.assistantId), {
          path: input.path,
          content: input.content,
          ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
        }),
      onSuccess: invalidate,
    }),
    restorePage: useMutation({
      mutationFn: (input: { assistantId: string; path: string; version: number }) =>
        apiPost<MemoryWorkspaceNode>(withAssistant(API.memoryWorkspaceRestore, input.assistantId), {
          path: input.path,
          version: input.version,
        }),
      onSuccess: invalidate,
    }),
    resolveReview: useMutation({
      mutationFn: (input: { assistantId: string; id: string; status: 'approved' | 'rejected' }) =>
        apiPost<MemoryWorkspaceReview>(
          withAssistant(API.memoryWorkspaceReview(input.id), input.assistantId),
          { status: input.status },
        ),
      onSuccess: invalidate,
    }),
    undo: useMutation({
      mutationFn: (input: { assistantId: string; eventId: string }) =>
        apiPost<{ ok: boolean; path: string | null }>(
          withAssistant(API.memoryWorkspaceUndo, input.assistantId),
          { eventId: input.eventId },
        ),
      onSuccess: invalidate,
    }),
    dream: useMutation({
      mutationFn: () => apiPost<MemoryDreamSummary>(API.memoryDream, {}),
      onSuccess: invalidate,
    }),
    /** v5.4 T2：只提交复核，确认前不落盘 */
    requestBulkMerge: useMutation({
      mutationFn: (input: { assistantId: string; paths: string[]; targetPath: string }) =>
        apiPost<MemoryWorkspaceReview>(
          withAssistant(API.memoryWorkspaceBulkMerge, input.assistantId),
          { paths: input.paths, targetPath: input.targetPath },
        ),
      onSuccess: invalidate,
    }),
    requestCrossImport: useMutation({
      mutationFn: (input: {
        assistantId: string;
        sourceAssistantId: string;
        paths: string[];
      }) =>
        apiPost<MemoryWorkspaceReview>(
          withAssistant(API.memoryWorkspaceImportCross, input.assistantId),
          { sourceAssistantId: input.sourceAssistantId, paths: input.paths },
        ),
      onSuccess: invalidate,
    }),
    /** v5.4：Markdown 导入（单文件或 zip） */
    importMarkdown: useMutation({
      mutationFn: (input: {
        assistantId: string;
        file: File;
        target: 'topics' | 'wiki';
        conflict: 'new' | 'overwrite';
        confirmOverwrite: boolean;
      }) => {
        const form = new FormData();
        form.set('file', input.file);
        form.set('target', input.target);
        form.set('conflict', input.conflict);
        form.set('confirmOverwrite', String(input.confirmOverwrite));
        return apiUpload<WorkspaceImportResult>(
          withAssistant(API.memoryWorkspaceImport, input.assistantId),
          form,
        );
      },
      onSuccess: invalidate,
    }),
  };
}

/** 导出当前助手的 Markdown zip（只导出，不提供导入） */
export function exportWorkspaceMarkdown(assistantId: string): Promise<void> {
  return downloadApiFile(
    withAssistant(API.memoryWorkspaceExport, assistantId),
    'memory-workspace.zip',
  );
}
