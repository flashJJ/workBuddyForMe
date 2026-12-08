// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StoryEventView, StoryThread } from '@wbfm/shared/types';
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

function ok(data: unknown) {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
}

describe('StoryLinePanel', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/story-line/events?')) return ok({ items: [performance], nextCursor: null });
      if (url === '/api/story-line/threads' || url.startsWith('/api/story-line/threads?')) {
        return ok({ items: [thread] });
      }
      if (init?.method === 'PATCH' || init?.method === 'PUT' || init?.method === 'POST') {
        return ok({ ...performance, ...(init.body ? JSON.parse(String(init.body)) : {}) });
      }
      return ok({});
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  async function open() {
    const summary = screen.getByText('故事线');
    fireEvent.click(summary);
    await screen.findByTestId('story-event');
  }

  it('展开后加载事件与线索，显示失效来源并可筛选', async () => {
    renderWithProviders(<StoryLinePanel />);
    expect(fetchMock).not.toHaveBeenCalled();
    await open();
    expect(screen.getByText('第一场')).toBeTruthy();
    expect(screen.getByText('原会议、消息或场景已不可用')).toBeTruthy();
    const source = screen.getByLabelText('全部来源');
    await userEvent.selectOptions(source, 'performance');
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) =>
      String(url).includes('sourceType=performance'))).toBe(true));
  });

  it('可创建线索、归入/移出事件并关闭线索', async () => {
    renderWithProviders(<StoryLinePanel />);
    await open();
    await userEvent.type(screen.getByPlaceholderText('线索标题，例如：发布安排'), '新线');
    await userEvent.click(screen.getByRole('button', { name: '新建线索' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'
      && String(fetchMock.mock.calls.at(-1)?.[0]).endsWith('/threads'))).toBe(true));

    const threadSelect = screen.getByLabelText('归入线索');
    await waitFor(() => expect(within(threadSelect).getByRole('option', { name: '发布线' })).toBeTruthy());
    await userEvent.selectOptions(threadSelect, 't1');
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) =>
      String(url).includes('/thread') && init?.method === 'PUT')).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) =>
      String(url).includes('/threads/t1') && init?.method === 'PATCH')).toBe(true));
  });

  it('演出遗忘需确认，提交期间禁用且只调用一次', async () => {
    renderWithProviders(<StoryLinePanel />);
    await open();
    await userEvent.click(screen.getByRole('button', { name: '遗忘' }));
    expect(screen.getByText('只移除故事事件，不会删除原场景、日记或剧本；重复操作不会产生额外影响。')).toBeTruthy();
    const confirm = screen.getAllByRole('button', { name: '遗忘' }).at(-1)!;
    await userEvent.dblClick(confirm);
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url, init]) =>
      String(url).includes('/forget') && init?.method === 'POST')).toHaveLength(1));
  });
});
