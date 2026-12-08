// @vitest-environment jsdom
import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StoryReview, StoryReviewPage } from '@wbfm/shared/types';
import { ApiClientError } from '@/lib/api/client';
import {
  invalidatedReviewFromError,
  mergeReviewPage,
  reviewQueryKey,
  useStoryReviewMutations,
} from './use-story-reviews';

const at = '2026-12-09T12:00:00.000Z';
const draft: StoryReview = {
  id: 'r1', assistantId: 'a', weekKey: '2026-12-07', weekStart: 's', weekEnd: 'e',
  status: 'draft', title: '旧标题', content: '旧正文', version: 1, generation: {},
  invalidReason: null, sources: [], createdAt: at, updatedAt: at,
  confirmedAt: null, discardedAt: null,
};
const invalidated: StoryReview = {
  ...draft, status: 'invalidated', title: '', content: '', version: 2,
  invalidReason: 'source-access-revoked',
};
const page = (items: StoryReview[]): StoryReviewPage => ({ items, nextCursor: null });

describe('review query reconciliation', () => {
  it('低版本旧 GET 不能覆盖失效快照，终态正文也不会重新进入缓存', () => {
    const merged = mergeReviewPage(page([invalidated]), page([draft]));
    expect(merged.items[0]).toMatchObject({
      status: 'invalidated', title: '', content: '', version: 2,
    });
    const discarded = mergeReviewPage(undefined, page([{
      ...draft, status: 'discarded', title: '残留', content: '残留',
    }]));
    expect(discarded.items[0]).toMatchObject({ title: '', content: '' });
  });

  it('失败响应只接受无正文的来源失效快照', () => {
    const error = new ApiClientError('STORY_REVIEW_SOURCE_INVALID', 'invalid', 409, {
      review: invalidated,
    });
    expect(invalidatedReviewFromError(error)).toEqual(invalidated);
    expect(invalidatedReviewFromError(new ApiClientError('CONFLICT', 'conflict', 409))).toBeNull();
    expect(invalidatedReviewFromError(new ApiClientError(
      'STORY_REVIEW_SOURCE_INVALID', 'bad', 409,
      { review: { ...invalidated, content: '不应接受' } },
    ))).toBeNull();
  });
});

describe('useStoryReviewMutations public variables', () => {
  it.each(['mutate', 'mutateAsync'] as const)('%s 转发第二参数并隐藏内部 context', async (method) => {
    const client = new QueryClient();
    client.setQueryData(reviewQueryKey({ assistantId: 'a', weekKey: '2026-12-07' }), page([draft]));
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => useStoryReviewMutations('a', '2026-12-07'), { wrapper },
    );
    const onSuccess = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: true, data: { ...draft, version: 2, status: 'confirmed' },
    }), { status: 200, headers: { 'content-type': 'application/json' } }));

    const variables = { reviewId: 'r1', action: 'confirm', expectedVersion: 1 } as const;
    if (method === 'mutateAsync') {
      await result.current.action.mutateAsync(variables, { onSuccess });
    } else {
      result.current.action.mutate(variables, { onSuccess });
    }

    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(onSuccess.mock.calls[0]![1]).toEqual({
      reviewId: 'r1', action: 'confirm', expectedVersion: 1,
    });
    expect(onSuccess.mock.calls[0]![1]).not.toHaveProperty('context');
    expect(fetchSpy.mock.calls[0]![1]?.body).toBe(JSON.stringify({ expectedVersion: 1 }));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['story-line', 'reviews', 'a', '2026-12-07'],
    }));
    fetchSpy.mockRestore();
    client.clear();
  });
});
