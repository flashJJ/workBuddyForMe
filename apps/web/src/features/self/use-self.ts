'use client';

import { useMutation } from '@tanstack/react-query';
import type {
  SelfDesire,
  SelfDesireStatus,
  SelfEvent,
  SelfMemory,
  SelfMemoryKind,
  SelfMemoryStatus,
  SelfProfile,
  SelfReflection,
  SelfStrategy,
  SelfTemporalOverview,
} from '@wbfm/shared/types';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import { apiGet, apiPost } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';
export { downloadSelfExport, useSelfMutations } from './hooks/use-self-mutations';
export type { SelfProfilePatch, SelfReflectResult } from './hooks/use-self-mutations';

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
