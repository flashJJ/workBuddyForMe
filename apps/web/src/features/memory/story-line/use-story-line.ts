'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  StoryEventPage,
  StoryThread,
  StoryThreadStatus,
} from '@wbfm/shared/types';
import { apiGet, apiPatch, apiPost, apiPut } from '@/lib/api/client';

export interface StoryFilters {
  sourceType: '' | 'meeting' | 'performance';
  threadId: string;
  keyword: string;
}

const key = {
  events: (filters: StoryFilters) => ['story-line', 'events', filters] as const,
  threads: (status: '' | StoryThreadStatus) => ['story-line', 'threads', status] as const,
};

function queryString(filters: StoryFilters, cursor?: string): string {
  const params = new URLSearchParams({ limit: '20' });
  if (filters.sourceType) params.set('sourceType', filters.sourceType);
  if (filters.threadId) params.set('threadId', filters.threadId);
  if (filters.keyword.trim()) params.set('keyword', filters.keyword.trim());
  if (cursor) params.set('cursor', cursor);
  return params.toString();
}

export function useStoryEvents(filters: StoryFilters, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: key.events(filters),
    queryFn: ({ pageParam }) => apiGet<StoryEventPage>(
      `/api/story-line/events?${queryString(filters, pageParam)}`,
    ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });
}

export function useStoryThreads(enabled: boolean, status: '' | StoryThreadStatus = '') {
  return useQuery({
    queryKey: key.threads(status),
    queryFn: () => apiGet<{ items: StoryThread[] }>(`/api/story-line/threads${status ? `?status=${status}` : ''}`),
    enabled,
  });
}

export function useStoryMutations() {
  const client = useQueryClient();
  const invalidate = () => client.invalidateQueries({ queryKey: ['story-line'] });
  const createThread = useMutation({
    mutationFn: (title: string) => apiPost<StoryThread>('/api/story-line/threads', { title }),
    onSuccess: invalidate,
  });
  const updateThread = useMutation({
    mutationFn: ({ id, ...body }: { id: string; status?: StoryThreadStatus; expectedVersion?: number }) =>
      apiPatch<StoryThread>(`/api/story-line/threads/${encodeURIComponent(id)}`, body),
    onSuccess: invalidate,
  });
  const setEventThread = useMutation({
    mutationFn: ({ eventId, threadId, expectedVersion }: {
      eventId: string; threadId: string | null; expectedVersion?: number;
    }) => apiPut(`/api/story-line/events/${encodeURIComponent(eventId)}/thread`, {
      threadId, expectedVersion,
    }),
    onSuccess: invalidate,
  });
  const forgetEvent = useMutation({
    mutationFn: ({ eventId, expectedVersion, memoryAction }: {
      eventId: string; expectedVersion?: number; memoryAction?: 'archive' | 'delete';
    }) => apiPost(`/api/story-line/events/${encodeURIComponent(eventId)}/forget`, {
      expectedVersion, memoryAction,
    }),
    onSuccess: invalidate,
  });
  return { createThread, updateThread, setEventThread, forgetEvent };
}
