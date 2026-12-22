// @vitest-environment jsdom
import * as React from 'react';
import { transferableAbortController } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupMsw } from '@wbfm/ai/testing/msw';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { StoryReviewSection } from './story-review-section';
import { currentWeekKey } from './use-story-reviews';
import {
  installStoryReviewHandlers,
  storyReviewDraft,
  type StoryReviewTestState,
} from './story-review-fixtures';

const defaultWeekKey = currentWeekKey();
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);
const state = vi.hoisted((): StoryReviewTestState => ({
  review: null,
  conflict: false,
  invalidateOnConflict: false,
  gets: 0,
  reviews: {},
  holdConfirm: false,
  releaseConfirm: null,
  getUrls: [],
  holdNextGet: false,
  releaseGet: null,
  failGetsAfterMutation: false,
  posts: [],
}));
const server = setupMsw();

describe('StoryReviewSection', () => {
  beforeEach(() => {
    state.review = { ...storyReviewDraft };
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
    installStoryReviewHandlers(server, state);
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
    state.review = { ...storyReviewDraft, status: 'invalidated', title: '', content: '',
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
    state.reviews.a = { ...storyReviewDraft };
    state.reviews.b = { ...storyReviewDraft, id: 'rb', title: 'B 标题', content: 'B 正文' };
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
