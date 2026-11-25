'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import type {
  MemoryDreamSummary,
  MemoryLifecycleStats,
  MemoryWorkspaceEvent,
  MemoryWorkspaceNode,
  MemoryWorkspaceReview,
  MemoryWorkspaceRevision,
  MemoryWorkspaceTreeEntry,
} from '@wbfm/shared/types';
import { apiGet, apiPost, apiPut } from '@/lib/api/client';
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
        apiPut<MemoryWorkspaceNode>(API.memoryWorkspacePage, {
          path: input.path,
          content: input.content,
          ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
        }),
      onSuccess: invalidate,
    }),
    restorePage: useMutation({
      mutationFn: (input: { assistantId: string; path: string; version: number }) =>
        apiPost<MemoryWorkspaceNode>(API.memoryWorkspaceRestore, {
          path: input.path,
          version: input.version,
        }),
      onSuccess: invalidate,
    }),
    resolveReview: useMutation({
      mutationFn: (input: { id: string; status: 'approved' | 'rejected' }) =>
        apiPost<MemoryWorkspaceReview>(API.memoryWorkspaceReview(input.id), {
          status: input.status,
        }),
      onSuccess: invalidate,
    }),
    undo: useMutation({
      mutationFn: (input: { eventId: string }) =>
        apiPost<{ ok: boolean; path: string | null }>(API.memoryWorkspaceUndo, input),
      onSuccess: invalidate,
    }),
    dream: useMutation({
      mutationFn: () => apiPost<MemoryDreamSummary>(API.memoryDream, {}),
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
