'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  SelfDateInput,
  SelfDateView,
  SelfTimelineEntry,
} from '@wbfm/shared/types';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

/** v5.10 纪念日与时间线数据层：写操作统一失效 ['self'] 前缀 */
export function useSelfDates() {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.selfDates,
    queryFn: () => apiGet<{ dates: SelfDateView[] }>(API.selfDates),
  });
}

export interface SelfTimelinePage {
  entries: SelfTimelineEntry[];
  total: number;
  nextOffset: number | null;
  /** 回显本次请求的偏移：分页切换时旧数据仍在缓存，组件据此拒绝错位合并 */
  offset: number;
}

export function useSelfTimeline(limit: number, offset: number) {
  const params = { limit, offset };
  const qs = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  }).toString();
  return useVisibleQuery({
    queryKey: QUERY_KEYS.selfTimeline(params),
    queryFn: async (): Promise<SelfTimelinePage> => {
      const page = await apiGet<Omit<SelfTimelinePage, 'offset'>>(
        `${API.selfTimeline}?${qs}`,
      );
      return { ...page, offset };
    },
  });
}

export function useSelfDateMutations() {
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: QUERY_KEYS.self });

  return {
    addDate: useMutation({
      mutationFn: (body: SelfDateInput) =>
        apiPost<{ date: SelfDateView }>(API.selfDates, body),
      onSuccess: invalidate,
    }),
    updateDate: useMutation({
      mutationFn: ({ id, ...body }: Partial<SelfDateInput> & { id: string }) =>
        apiPatch<{ date: SelfDateView }>(API.selfDate(id), body),
      onSuccess: invalidate,
    }),
    deleteDate: useMutation({
      mutationFn: (id: string) => apiDelete<{ deleted: boolean }>(API.selfDate(id)),
      onSuccess: invalidate,
    }),
  };
}
