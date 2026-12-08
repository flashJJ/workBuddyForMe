// @vitest-environment jsdom
import * as React from 'react';
import { transferableAbortController } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StoryEventView, StoryThread } from '@wbfm/shared/types';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { renderWithProviders } from '@/test/render';
import { StoryLinePanel } from './story-line-panel';

const at = '2026-12-08T00:00:00.000Z';
const thread: StoryThread = {
  id: 't1', title: '发布线', theme: '', tags: [], status: 'open', cliffhanger: null,
  lastEventAt: at, sourceSceneIds: [], legacyLastAt: null, version: 1,
  createdAt: at, updatedAt: at, migratedFrom: null,
};
const performance: StoryEventView = {
  id: 'e1', sourceType: 'performance', sourceKey: 'performance:gen.a', sourceEventId: 'gen.a',
  meetingId: null, sceneId: 'gen.a', memoryId: null, threadId: null, eventType: 'scene',
  title: '第一场', theme: '舞台', tags: [], cliffhanger: null, resolves: null, evidence: [],
  occurredAt: at, createdAt: at, updatedAt: at, status: 'active', version: 1,
  memoryContent: null, memoryStatus: null, recipients: [], sourceAvailable: false,
};
const closedThread: StoryThread = { ...thread, id: 't2', title: '已关闭线', status: 'closed' };

const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

const state = vi.hoisted(() => ({
  calls: [] as Array<{ url: string; method: string; body: unknown }>,
  pageTwo: false,
  forgetFailure: false,
}));
const server = setupMsw();

describe('StoryLinePanel', () => {
  beforeEach(() => {
    state.calls = [];
    state.pageTwo = false;
    state.forgetFailure = false;
    const respond = async ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      const body = request.method === 'GET' ? null : await request.json().catch(() => null);
      state.calls.push({ url: url.pathname + url.search, method: request.method, body });
      if (url.pathname === '/api/story-line/events') {
        const secondPage = url.searchParams.has('cursor');
        const items = secondPage && state.pageTwo
          ? [{ ...performance, id: 'e2', title: '第二场' }]
          : [performance];
        const nextCursor = !secondPage && state.pageTwo ? 'cursor-2' : null;
        return HttpResponse.json({ success: true, data: { items, nextCursor } });
      }
      if (url.pathname === '/api/story-line/threads') {
        const status = url.searchParams.get('status');
        const items = status === 'closed' ? [closedThread] : [thread, closedThread];
        return HttpResponse.json({ success: true, data: { items } });
      }
      if (url.pathname.endsWith('/forget') && state.forgetFailure) {
        return HttpResponse.json({ success: false, error: { code: 'CONFLICT', message: '版本冲突' } },
          { status: 409 });
      }
      return HttpResponse.json({ success: true, data: { ...performance, ...(body as object) } });
    };
    server.use(
      http.get('*/api/assistants', () => HttpResponse.json({ success: true,
        data: [{ id: 'a', name: '助手 A' }] })),
      http.get('*/api/story-line/reviews', () => HttpResponse.json({ success: true,
        data: { items: [], nextCursor: null } })),
      http.get('*/api/story-line/events', respond),
      http.get('*/api/story-line/threads', respond),
      http.post('*/api/story-line/threads', respond),
      http.patch('*/api/story-line/threads/*', respond),
      http.put('*/api/story-line/events/*', respond),
      http.post('*/api/story-line/events/*', respond),
    );
  });

  async function open() {
    fireEvent.click(screen.getByText('故事线'));
    await screen.findByPlaceholderText('线索标题，例如：发布安排');
    await waitFor(() => expect(state.calls.length).toBeGreaterThan(0));
    await screen.findByTestId('story-event');
  }

  it('展开后加载事件与线索，显示失效来源并可筛选', async () => {
    renderWithProviders(<StoryLinePanel />);
    expect(state.calls).toHaveLength(0);
    await open();
    expect(screen.getByText('第一场')).toBeTruthy();
    expect(screen.getByText('原会议、消息或场景已不可用')).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText('全部来源'), 'performance');
    await waitFor(() => expect(state.calls.some((call) =>
      call.url.includes('sourceType=performance'))).toBe(true));
  });

  it('可创建线索、归入/移出事件并关闭线索', async () => {
    renderWithProviders(<StoryLinePanel />);
    await open();
    await userEvent.type(screen.getByPlaceholderText('线索标题，例如：发布安排'), '新线');
    await userEvent.click(screen.getByRole('button', { name: '新建线索' }));
    await waitFor(() => expect(state.calls.some((call) => call.method === 'POST'
      && call.url.endsWith('/threads'))).toBe(true));

    const threadSelect = screen.getByLabelText('归入线索');
    await waitFor(() => expect(within(threadSelect).getByRole('option', { name: '发布线' })).toBeTruthy());
    await userEvent.selectOptions(threadSelect, 't1');
    await waitFor(() => expect(state.calls.some((call) =>
      call.url.includes('/thread') && call.method === 'PUT')).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(state.calls.some((call) =>
      call.url.includes('/threads/t1') && call.method === 'PATCH')).toBe(true));
  });

  it('加载更多后失效重取不重复追加事件', async () => {
    state.pageTwo = true;
    renderWithProviders(<StoryLinePanel />);
    await open();
    await userEvent.click(screen.getByRole('button', { name: '加载更多' }));
    await screen.findByText('第二场');
    const firstThread = screen.getAllByTestId('story-thread')[0]!;
    const closeButton = within(firstThread).getByRole('button', { name: '关闭' });
    await userEvent.click(closeButton);
    await waitFor(() => expect(state.calls.filter((call) => call.method === 'GET'
      && call.url.includes('cursor=cursor-2')).length).toBeGreaterThanOrEqual(2));
    expect(screen.getAllByText('第一场')).toHaveLength(1);
    expect(screen.getAllByText('第二场')).toHaveLength(1);
  });

  it('线索状态筛选只过滤侧栏，关联下拉仍保留全部线索', async () => {
    renderWithProviders(<StoryLinePanel />);
    await open();
    await userEvent.click(screen.getByRole('button', { name: '已关闭' }));
    await waitFor(() => expect(state.calls.some((call) => call.url.includes('status=closed'))).toBe(true));
    const select = screen.getByLabelText('归入线索');
    expect(within(select).getByRole('option', { name: '发布线' })).toBeTruthy();
    expect(within(select).getByRole('option', { name: '已关闭线' })).toBeTruthy();
    expect(screen.getAllByTestId('story-thread')).toHaveLength(1);
  });

  it('遗忘失败时保留确认框并显示错误，允许重试', async () => {
    state.forgetFailure = true;
    renderWithProviders(<StoryLinePanel />);
    await open();
    await userEvent.click(screen.getByRole('button', { name: '遗忘' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: '遗忘' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(state.calls.filter((call) => call.url.includes('/forget') && call.method === 'POST')).toHaveLength(1);
  });

  it('演出遗忘需确认，提交期间禁用且只调用一次', async () => {
    renderWithProviders(<StoryLinePanel />);
    await open();
    await userEvent.click(screen.getByRole('button', { name: '遗忘' }));
    expect(screen.getByText('只移除故事事件，不会删除原场景、日记或剧本；重复操作不会产生额外影响。')).toBeTruthy();
    const confirm = screen.getAllByRole('button', { name: '遗忘' }).at(-1)!;
    await userEvent.dblClick(confirm);
    await waitFor(() => expect(state.calls.filter((call) =>
      call.url.includes('/forget') && call.method === 'POST')).toHaveLength(1));
  });
});
