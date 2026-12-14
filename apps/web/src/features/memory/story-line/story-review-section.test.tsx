// @vitest-environment jsdom
import * as React from 'react';
import { transferableAbortController } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StoryReview } from '@wbfm/shared/types';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { StoryReviewSection } from './story-review-section';
import { currentWeekKey } from './use-story-reviews';

const at = '2026-12-09T12:00:00.000Z';
const defaultWeekKey = currentWeekKey();
const draft: StoryReview = {
  id: 'r1', assistantId: 'a', weekKey: '2026-12-07', weekStart: 's', weekEnd: 'e',
  status: 'draft', title: '一周', content: '草案正文', version: 1, generation: {},
  invalidReason: null, sources: [{ eventId: 'e1', memoryId: null, sourceKey: 'k', meetingId: null }],
  createdAt: at, updatedAt: at, confirmedAt: null, discardedAt: null,
};
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);
const state = vi.hoisted(() => ({ review: null as StoryReview | null, conflict: false,
  invalidateOnConflict: false, gets: 0, reviews: {} as Record<string, StoryReview>,
  holdConfirm: false, releaseConfirm: null as null | (() => void),
  getUrls: [] as string[],
  holdNextGet: false, releaseGet: null as null | (() => void),
  failGetsAfterMutation: false,
  posts: [] as Array<{ method: string; url: string; body: unknown }> }));
const server = setupMsw();

describe('StoryReviewSection', () => {
  beforeEach(() => {
    state.review = { ...draft };
    state.conflict = false;
    state.invalidateOnConflict = false;
    state.gets = 0;
    state.reviews = {};
    state.holdConfirm = false;
    state.releaseConfirm = null;
    state.getUrls = [];
    state.holdNextGet = false;
    state.releaseGet = null;
    state.failGetsAfterMutation = false;
    state.posts = [];
    const record = async ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      const body = request.method === 'GET' ? null : await request.json().catch(() => null);
      state.posts.push({ method: request.method, url: url.pathname, body });
      return null;
    };
    server.use(
      http.get('*/api/assistants', () => HttpResponse.json({ success: true, data: [
        { id: 'a', name: '助手 A' }, { id: 'b', name: '助手 B' },
      ] })),
      http.get('*/api/story-line/reviews', async ({ request }) => {
        state.gets++;
        state.getUrls.push(request.url);
        await record({ request });
        const assistant = new URL(request.url).searchParams.get('assistantId') ?? 'a';
        const review = state.reviews[assistant] ?? state.review;
        const payload = { items: review ? [{ ...review }] : [], nextCursor: null };
        if (state.holdNextGet) {
          state.holdNextGet = false;
          await new Promise<void>((resolve) => { state.releaseGet = resolve; });
        }
        if (state.failGetsAfterMutation && state.gets >= 2) {
          return HttpResponse.json({ success: false,
            error: { code: 'INTERNAL_ERROR', message: 'offline' } }, { status: 500 });
        }
        return HttpResponse.json({ success: true, data: payload });
      }),
      http.post('*/api/story-line/reviews', async ({ request }) => {
        await record({ request });
        state.review = { ...draft, id: 'generated', version: 1 };
        return HttpResponse.json({ success: true, data: state.review }, { status: 201 });
      }),
      http.patch('*/api/story-line/reviews/*', async ({ request }) => {
        const body = await request.json() as Partial<StoryReview>;
        state.posts.push({ method: 'PATCH', url: new URL(request.url).pathname, body });
        if (state.conflict) return HttpResponse.json({ success: false,
          error: { code: 'CONFLICT', message: '版本冲突，请刷新' } }, { status: 409 });
        state.review = { ...state.review!, ...body, version: 2 };
        return HttpResponse.json({ success: true, data: state.review });
      }),
      http.post('*/api/story-line/reviews/*', async ({ request }) => {
        await record({ request });
        if (state.holdConfirm && request.url.includes('/confirm')) {
          await new Promise<void>((resolve) => { state.releaseConfirm = resolve; });
        }
        if (state.conflict) {
          if (state.invalidateOnConflict) {
            state.review = { ...draft, status: 'invalidated', title: '', content: '',
              invalidReason: 'source-access-revoked', version: 2 };
            const assistant = new URL(request.url).searchParams.get('assistantId') ?? 'a';
            state.reviews[assistant] = { ...state.review };
          }
          return HttpResponse.json({ success: false,
            error: {
              code: state.invalidateOnConflict ? 'STORY_REVIEW_SOURCE_INVALID' : 'CONFLICT',
              message: state.invalidateOnConflict
                ? '来源已失效，回顾正文已清除：source-access-revoked' : '版本冲突，请刷新',
              ...(state.invalidateOnConflict ? { details: { review: state.review } } : {}),
            } }, { status: 409 });
        }
        const action = request.url.includes('/confirm/') ? 'confirmed' : 'discarded';
        state.review = { ...state.review!, status: action as StoryReview['status'], version: 2,
          ...(action === 'discarded' ? { title: '', content: '' } : {}) };
        return HttpResponse.json({ success: true, data: state.review });
      }),
    );
  });

  it('懒加载助手与草案，可生成、查看来源、编辑并确认', async () => {
    state.review = null;
    const view = renderWithProviders(<StoryReviewSection enabled={false} />);
    expect(screen.queryByTestId('story-review-section')).toBeNull();
    view.rerender(<StoryReviewSection enabled />);
    await screen.findByText('本周还没有回顾。生成前请确认已有授权可见的故事事件。');
    await userEvent.click(screen.getByRole('button', { name: '生成草案' }));
    await screen.findByText('草案正文');
    await userEvent.click(screen.getByRole('button', { name: '查看来源' }));
    expect(screen.getByText('e1')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '编辑' }));
    const textarea = screen.getByLabelText('本周回顾');
    await userEvent.clear(textarea);
    await userEvent.type(textarea, '修改后的正文');
    await userEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(state.posts.some((call) => call.method === 'PATCH')).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: '确认回顾' }));
    await waitFor(() => expect(state.posts.some((call) => call.url.endsWith('/confirm'))).toBe(true));
  });

  it('409 显示错误且保留操作入口；失效记录不显示正文编辑', async () => {
    state.conflict = true;
    renderWithProviders(<StoryReviewSection enabled />);
    await screen.findByText('草案正文');
    await userEvent.click(screen.getByRole('button', { name: '确认回顾' }));
    await screen.findByRole('alert');
    expect(screen.getByText(/版本冲突/)).toBeTruthy();
    state.review = { ...draft, status: 'invalidated', title: '', content: '',
      invalidReason: 'source-access-revoked', version: 3 };
    await userEvent.click(screen.getByRole('button', { name: '刷新' }));
    const article = await screen.findByTestId('story-review');
    expect(within(article).queryByRole('button', { name: '编辑' })).toBeNull();
    expect(within(article).getByText('source-access-revoked')).toBeTruthy();
    expect(within(article).queryByText('草案正文')).toBeNull();
  });

  it('失效 409 后自动 refetch，无需手动刷新即清除旧正文', async () => {
    state.conflict = true;
    state.invalidateOnConflict = true;
    renderWithProviders(<StoryReviewSection enabled />);
    await screen.findByText('草案正文');
    expect(state.gets).toBe(1);
    await userEvent.click(screen.getByRole('button', { name: '确认回顾' }));
    await screen.findByRole('alert');
    await waitFor(() => expect(state.gets).toBeGreaterThanOrEqual(2));
    await screen.findByText('source-access-revoked');
    const article = screen.getByTestId('story-review');
    expect(within(article).queryByText('草案正文')).toBeNull();
    expect(within(article).queryByRole('button', { name: '编辑' })).toBeNull();
    expect(within(article).getByText('已失效')).toBeTruthy();
    expect(state.gets).toBe(2);
  });

  it.each(['assistant', 'week'] as const)('请求中切换%s后，旧 confirm 只失效原查询且不显示旧正文', async (kind) => {
    state.holdConfirm = true;
    state.conflict = true;
    state.invalidateOnConflict = true;
    state.reviews.a = { ...draft };
    state.reviews.b = { ...draft, id: 'rb', title: 'B 标题', content: 'B 正文' };
    renderWithProviders(<StoryReviewSection enabled />);
    await screen.findByText('草案正文');
    await userEvent.click(screen.getByRole('button', { name: '确认回顾' }));
    await waitFor(() => expect(state.releaseConfirm).not.toBeNull());
    if (kind === 'assistant') {
      await userEvent.selectOptions(screen.getByLabelText('助手'), 'b');
      await screen.findByText('B 正文');
    } else {
      await userEvent.clear(screen.getByLabelText('周起始日（周一）'));
      await userEvent.type(screen.getByLabelText('周起始日（周一）'), '2026-11-30');
    }
    const newKeyGetsBefore = state.getUrls.filter((url) => kind === 'assistant'
      ? url.includes('assistantId=b') : url.includes('weekKey=2026-11-30')).length;
    state.releaseConfirm?.();
    if (kind === 'assistant') {
      await userEvent.selectOptions(screen.getByLabelText('助手'), 'a');
    } else {
      await userEvent.clear(screen.getByLabelText('周起始日（周一）'));
      await userEvent.type(screen.getByLabelText('周起始日（周一）'), defaultWeekKey);
    }
    const article = await screen.findByTestId('story-review');
    await waitFor(() => expect(state.getUrls.filter((url) =>
      url.includes('assistantId=a') && url.includes(`weekKey=${defaultWeekKey}`)).length).toBeGreaterThanOrEqual(2));
    expect(state.getUrls.filter((url) => kind === 'assistant'
      ? url.includes('assistantId=b') : url.includes('weekKey=2026-11-30')).length).toBe(newKeyGetsBefore);
    await within(article).findByText('source-access-revoked');
    expect(within(article).queryByText('草案正文')).toBeNull();
    expect(within(article).queryByRole('button', { name: '编辑' })).toBeNull();
  });

  it('失效后自动重取失败，仍立即清除旧正文与编辑/确认入口', async () => {
    state.conflict = true;
    state.invalidateOnConflict = true;
    state.failGetsAfterMutation = true;
    renderWithProviders(<StoryReviewSection enabled />);
    await screen.findByText('草案正文');
    await userEvent.click(screen.getByRole('button', { name: '确认回顾' }));
    await screen.findByText('source-access-revoked');
    await waitFor(() => expect(state.gets).toBeGreaterThanOrEqual(2));
    const article = screen.getByTestId('story-review');
    expect(within(article).queryByText('草案正文')).toBeNull();
    expect(within(article).queryByRole('button', { name: '编辑' })).toBeNull();
    expect(within(article).queryByRole('button', { name: '确认回顾' })).toBeNull();
    expect(within(article).getByRole('button', { name: '丢弃' })).toBeTruthy();
  });

  it('普通冲突后重取失败，旧正文与写操作进入不确定遮蔽态', async () => {
    state.conflict = true;
    state.failGetsAfterMutation = true;
    renderWithProviders(<StoryReviewSection enabled />);
    await screen.findByText('草案正文');
    await userEvent.click(screen.getByRole('button', { name: '确认回顾' }));
    await screen.findByText(/暂时无法确认最新来源状态/);
    const article = screen.getByTestId('story-review');
    expect(within(article).queryByText('草案正文')).toBeNull();
    expect(within(article).queryByRole('button', { name: '编辑' })).toBeNull();
    expect(within(article).queryByRole('button', { name: '确认回顾' })).toBeNull();
  });

  it('旧 GET 晚于失效响应返回，也不能恢复旧草案', async () => {
    state.conflict = true;
    state.invalidateOnConflict = true;
    renderWithProviders(<StoryReviewSection enabled />);
    await screen.findByText('草案正文');
    state.holdNextGet = true;
    await userEvent.click(screen.getByRole('button', { name: '刷新' }));
    await waitFor(() => expect(state.releaseGet).not.toBeNull());
    await userEvent.click(screen.getByRole('button', { name: '确认回顾' }));
    await screen.findByText('source-access-revoked');
    state.releaseGet?.();
    await waitFor(() => expect(state.gets).toBeGreaterThanOrEqual(3));
    await waitFor(() => expect(screen.queryByText('草案正文')).toBeNull());
    expect(screen.getByTestId('story-review').textContent).toContain('source-access-revoked');
    expect(screen.queryByRole('button', { name: '编辑' })).toBeNull();
  });

  it('生产 retry:1 首次后台重取失败、error 尚为空时也立即遮蔽旧正文', async () => {
    const queryClient = createTestQueryClient();
    queryClient.setDefaultOptions({ queries: {
      retry: 1, retryDelay: 60_000, gcTime: Infinity, staleTime: 30_000,
    } });
    state.conflict = true;
    state.failGetsAfterMutation = true;
    const view = renderWithProviders(<StoryReviewSection enabled />, undefined, queryClient);
    await screen.findByText('草案正文');
    await userEvent.click(screen.getByRole('button', { name: '确认回顾' }));
    await screen.findByText(/暂时无法确认最新来源状态/);
    const article = screen.getByTestId('story-review');
    expect(within(article).queryByText('草案正文')).toBeNull();
    expect(within(article).queryByRole('button', { name: '编辑' })).toBeNull();
    expect(within(article).queryByRole('button', { name: '确认回顾' })).toBeNull();
    const queryState = queryClient.getQueryState([
      'story-line', 'reviews', 'a', defaultWeekKey,
    ]);
    expect(queryState?.error).toBeNull();
    expect(queryState?.fetchFailureReason).not.toBeNull();
    expect(queryState?.fetchFailureCount).toBeGreaterThanOrEqual(1);
    view.unmount();
    queryClient.clear();
  });

  it('重复点击丢弃只提交一次，切换助手重新查询', async () => {
    renderWithProviders(<StoryReviewSection enabled />);
    await screen.findByText('草案正文');
    const discard = screen.getByRole('button', { name: '丢弃' });
    await userEvent.dblClick(discard);
    await waitFor(() => expect(state.posts.filter((call) =>
      call.url.endsWith('/discard') && call.method === 'POST')).toHaveLength(1));
    await userEvent.selectOptions(screen.getByLabelText('助手'), 'b');
    await waitFor(() => expect(state.posts.filter((call) => call.method === 'GET').length)
      .toBeGreaterThanOrEqual(2));
  });
});
