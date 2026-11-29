'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  SelfDesire,
  SelfDesireKind,
  SelfDesireStatus,
  SelfEvent,
  SelfImportResult,
  SelfMemory,
  SelfMemoryKind,
  SelfMemoryStatus,
  SelfProfile,
  SelfReflection,
  SelfStrategy,
  SelfTemporalOverview,
} from '@wbfm/shared/types';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import { apiDelete, apiGet, apiPatch, apiPost, withManagedHeaders } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

/** v5.8 面板数据层：概览、记忆、心愿、反思、策略、审计与全部写操作。 */

export interface SelfOverviewSettings {
  selfMemoryEnabled: boolean;
  selfReflectEnabled: boolean;
  selfIdleExpressionEnabled: boolean;
  selfInitiativeEnabled: boolean;
  selfInitiativeDailyLimit: number;
  selfInitiativeMinGapMinutes: number;
}

export interface SelfOverviewData {
  profile: SelfProfile;
  counts: {
    memories: number;
    candidates: number;
    desires: number;
    strategies: number;
  };
  settings: SelfOverviewSettings;
  /** v5.10：相处天数、上次聊天、下一个日子与本周统计 */
  temporal: SelfTemporalOverview;
}

export type SelfMemoryFilter = {
  status?: SelfMemoryStatus | '';
  kind?: SelfMemoryKind | '';
  limit?: number;
  search?: string;
  sort?: 'recent' | 'importance';
  offset?: number;
};

function memoryQueryString(filter: SelfMemoryFilter): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  if (filter.status) params.status = filter.status;
  if (filter.kind) params.kind = filter.kind;
  if (filter.search?.trim()) params.search = filter.search.trim();
  if (filter.sort) params.sort = filter.sort;
  params.limit = filter.limit ?? 50;
  if (filter.offset) params.offset = filter.offset;
  return params;
}

export function useSelfOverview(options: { enabled?: boolean } = {}) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.self,
    queryFn: () => apiGet<SelfOverviewData>(API.self),
    enabled: options.enabled ?? true,
  });
}

/** v5.12：她了解到的跨助手近况（只读，不含对话正文） */
export interface SelfOperatorItem {
  assistantId: string;
  assistantName: string;
  conversationId: string;
  title: string;
  at: string;
  detail: string;
}

export function useSelfOperator() {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.selfOperator,
    queryFn: () => apiGet<{ items: SelfOperatorItem[] }>(API.selfOperator),
  });
}

/** v5.18：她会翻到的旧对话片段（只读预览） */
export interface SelfOperatorSnippet {
  assistantName: string;
  conversationId: string;
  /** v5.20：命中消息 id，用于精确跳转 */
  messageId: string;
  title: string;
  at: string;
  content: string;
}

/** v5.21：检索预览结果；disabled 表示「自我记忆」开关关闭，不代表没有命中 */
export interface SelfOperatorSearchResult {
  snippets: SelfOperatorSnippet[];
  disabled: boolean;
}

export function useSelfOperatorSearch() {
  return useMutation({
    mutationFn: (query: string) =>
      apiPost<SelfOperatorSearchResult>(API.selfOperatorSearch, { query }),
  });
}

export function useSelfMemories(filter: SelfMemoryFilter = {}) {
  const params = memoryQueryString(filter);
  const qs = new URLSearchParams(
    Object.entries(params).map(([key, value]) => [key, String(value)]),
  ).toString();
  return useVisibleQuery({
    queryKey: QUERY_KEYS.selfMemories(params),
    queryFn: () =>
      apiGet<{ memories: SelfMemory[]; total: number; nextOffset: number | null }>(
        `${API.selfMemories}?${qs}`,
      ),
  });
}

export function useSelfDesires(status: SelfDesireStatus | '' = '') {
  const qs = status ? `?status=${status}` : '';
  return useVisibleQuery({
    queryKey: QUERY_KEYS.selfDesires(status),
    queryFn: () => apiGet<{ desires: SelfDesire[] }>(`${API.selfDesires}${qs}`),
  });
}

export function useSelfReflections() {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.selfReflections,
    queryFn: () => apiGet<{ reflections: SelfReflection[] }>(API.selfReflections),
  });
}

export function useSelfStrategies(status: 'active' | 'retired' = 'active') {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.selfStrategies(status),
    queryFn: () => apiGet<{ strategies: SelfStrategy[] }>(`${API.selfStrategies}?status=${status}`),
  });
}

export function useSelfEvents() {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.selfEvents,
    queryFn: () => apiGet<{ events: SelfEvent[] }>(API.selfEvents),
  });
}

export interface SelfReflectResult {
  reflection: SelfReflection | null;
  applied: boolean;
  reason: string;
}

export type SelfProfilePatch = Partial<{
  displayName: string;
  selfReference: string | null;
  origin: string | null;
  traits: string[];
  likes: string[];
  dislikes: string[];
  boundaries: string[];
  status: 'active' | 'paused';
}>;

/** 全部写操作：成功后统一失效 `['self']` 前缀，概览与各列表一起刷新 */
export function useSelfMutations() {
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: QUERY_KEYS.self });

  return {
    updateProfile: useMutation({
      mutationFn: (body: SelfProfilePatch) => apiPatch<{ profile: SelfProfile }>(API.self, body),
      onSuccess: invalidate,
    }),
    reset: useMutation({
      mutationFn: () =>
        apiPost<{ archivedMemories: number; archivedDesires: number; resetNarrative: boolean }>(
          API.selfReset,
          { confirm: true },
        ),
      onSuccess: invalidate,
    }),
    importSelf: useMutation({
      mutationFn: (payload: unknown) =>
        apiPost<{ result: SelfImportResult }>(API.selfImport, payload),
      onSuccess: invalidate,
    }),
    awaken: useMutation({
      mutationFn: () =>
        apiPost<{ profile: SelfProfile; created: boolean; say: string | null }>(API.selfAwaken),
      onSuccess: invalidate,
    }),
    memoryAction: useMutation({
      mutationFn: ({ id, action }: { id: string; action: 'confirm' | 'archive' | 'promote' }) =>
        apiPatch<{ memory: SelfMemory }>(API.selfMemory(id), { action }),
      onSuccess: invalidate,
    }),
    deleteMemory: useMutation({
      mutationFn: (id: string) => apiDelete<{ deleted: boolean }>(API.selfMemory(id)),
      onSuccess: invalidate,
    }),
    addDesire: useMutation({
      mutationFn: (body: { kind: SelfDesireKind; content: string; intensity?: number }) =>
        apiPost<{ desire: SelfDesire }>(API.selfDesires, body),
      onSuccess: invalidate,
    }),
    patchDesire: useMutation({
      mutationFn: ({
        id,
        status,
        intensity,
      }: {
        id: string;
        status: Exclude<SelfDesireStatus, 'expired'>;
        intensity?: number;
      }) => apiPatch<{ desire: SelfDesire }>(API.selfDesire(id), { status, intensity }),
      onSuccess: invalidate,
    }),
    reflect: useMutation({
      mutationFn: (force?: boolean) => apiPost<SelfReflectResult>(API.selfReflect, { force }),
      onSuccess: invalidate,
    }),
    applyReflection: useMutation({
      mutationFn: (id: string) =>
        apiPost<{ reflection: SelfReflection; profile: SelfProfile | null }>(
          API.selfReflectionApply(id),
        ),
      onSuccess: invalidate,
    }),
    rejectReflection: useMutation({
      mutationFn: (id: string) =>
        apiPost<{ rejected: boolean }>(API.selfReflectionReject(id)),
      onSuccess: invalidate,
    }),
    retireStrategy: useMutation({
      mutationFn: (id: string) =>
        apiPatch<{ strategy: SelfStrategy }>(API.selfStrategy(id), { status: 'retired' }),
      onSuccess: invalidate,
    }),
    updateStrategy: useMutation({
      mutationFn: ({
        id,
        ...body
      }: {
        id: string;
        statement?: string;
        locked?: boolean;
        status?: 'active' | 'retired';
      }) => apiPatch<{ strategy: SelfStrategy }>(API.selfStrategy(id), body),
      onSuccess: invalidate,
    }),
  };
}

/** 导出为附件流（带托管令牌），浏览器侧触发下载 */
export async function downloadSelfExport(format: 'json' | 'md'): Promise<void> {
  const response = await fetch(`${API.selfExport}?format=${format}`, withManagedHeaders());
  if (!response.ok) throw new Error('导出失败');
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') ?? '';
  const matched = /filename="([^"]+)"/.exec(disposition);
  const filename = matched?.[1] ?? `wbfm-self.${format}`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
