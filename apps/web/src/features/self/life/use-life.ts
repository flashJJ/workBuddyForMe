'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  CharacterBible,
  CharacterBiblePatch,
  LifeBook,
  LifeBookAction,
  LifeDecisionLog,
} from '@wbfm/shared/pet-life';
import { apiDelete, apiGet, apiPost, apiPut } from '@/lib/api/client';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';

const BIBLE_KEY = ['self-life-bible'] as const;
const BOOK_KEY = ['self-life-book'] as const;
const DECISIONS_KEY = ['self-life-decisions'] as const;

export interface CharacterBibleView {
  bible: CharacterBible;
  defaulted: boolean;
}

export function useCharacterBible() {
  return useVisibleQuery({
    queryKey: BIBLE_KEY,
    queryFn: () => apiGet<CharacterBibleView>('/api/self/life/bible'),
  });
}

export function useLifeBook() {
  return useVisibleQuery({
    queryKey: BOOK_KEY,
    queryFn: () => apiGet<{ book: LifeBook }>('/api/self/life/book'),
  });
}

export function useDecisionLog() {
  return useVisibleQuery({
    queryKey: DECISIONS_KEY,
    queryFn: () => apiGet<{ log: LifeDecisionLog }>('/api/self/life/decisions?limit=8'),
  });
}

export function useLifeMutations() {
  const qc = useQueryClient();
  const saveBible = useMutation({
    mutationFn: (patch: CharacterBiblePatch) =>
      apiPut<CharacterBibleView>('/api/self/life/bible', patch as Record<string, unknown>),
    onSuccess: (data) => qc.setQueryData(BIBLE_KEY, data),
  });
  const resetBible = useMutation({
    mutationFn: () => apiDelete<CharacterBibleView>('/api/self/life/bible'),
    onSuccess: (data) => qc.setQueryData(BIBLE_KEY, data),
  });
  const bookAction = useMutation({
    mutationFn: (action: LifeBookAction) =>
      apiPost<{ book: LifeBook }>('/api/self/life/book', { action }),
    onSuccess: (data) => qc.setQueryData(BOOK_KEY, data),
  });
  return { saveBible, resetBible, bookAction };
}
