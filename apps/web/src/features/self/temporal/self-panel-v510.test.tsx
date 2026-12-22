// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { SelfPanel } from '../self-panel';
import { SelfReviewCard } from './self-review-card';
import { DATE, OVERVIEW, ok, withinCard } from './self-panel-v510-fixtures';

// v5.19：自我面板内嵌「回到原对话」入口，需要 Next 路由上下文
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

describe('她的自我面板 v5.10（这一周、纪念日、时间线）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let posted: unknown = null;
  let patched: unknown = null;
  let overviewOverride: unknown = null;
  let timelineHandler: ((url: string) => unknown) | null = null;

  beforeEach(() => {
    posted = null;
    patched = null;
    overviewOverride = null;
    timelineHandler = null;
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/self') return ok(overviewOverride ?? OVERVIEW);
      if (url === '/api/voice/settings') return ok({ proactiveEnabled: true });
      if (url === '/api/self/operator') {
        return ok({
          items: [
            {
              assistantId: 'a1',
              assistantName: '雪团',
              conversationId: 'c9',
              title: '学 Python',
              at: '2026-11-28T09:00:00.000Z',
              detail: '已过基础语法，开始看函数。',
            },
          ],
        });
      }
      if (url.startsWith('/api/self/memories')) return ok({ memories: [], total: 0, nextOffset: null });
      if (url.startsWith('/api/self/desires')) return ok({ desires: [] });
      if (url === '/api/self/reflections') return ok({ reflections: [] });
      if (url.startsWith('/api/self/strategies')) return ok({ strategies: [] });
      if (url === '/api/self/events') return ok({ events: [] });
      if (url === '/api/self/dates' && init?.method === 'POST') {
        posted = JSON.parse(String(init.body)) as unknown;
        return ok({ date: DATE }, 201);
      }
      if (url === '/api/self/dates') return ok({ dates: [DATE] });
      if (url.startsWith('/api/self/dates/') && init?.method === 'PATCH') {
        patched = JSON.parse(String(init.body)) as unknown;
        return ok({ date: { ...DATE, enabled: false } });
      }
      if (url.startsWith('/api/self/timeline')) {
        if (timelineHandler) return ok(timelineHandler(url));
        return ok({
          entries: [
            {
              id: 'date:9',
              kind: 'date',
              at: '2026-11-20T00:00:00.000Z',
              title: '记下了「她的生日」',
              refKind: 'date',
              refId: '9',
            },
          ],
          total: 1,
          nextOffset: null,
        });
      }
      return ok({});
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('这一周：相处天数、四项统计与下一个日子', async () => {
    renderWithProviders(<SelfPanel />);
    const card = await screen.findByTestId('self-review-card');
    expect(card.textContent).toContain('相处第 45 天');
    expect(card.textContent).toContain('新增记忆');
    expect(card.textContent).toContain('她的生日');
    expect(card.textContent).toContain('还有 3 天');
  });

  it('今天就是纪念日：不再显示「还有 0 天」', () => {
    renderWithProviders(
      <SelfReviewCard
        temporal={{ ...OVERVIEW.temporal, nextDate: { ...DATE, daysUntil: 0 } }}
      />,
    );
    expect(screen.getByText('今天就是：她的生日')).toBeTruthy();
    expect(screen.queryByText(/还有 0 天/)).toBeNull();
  });

  it('添加纪念日：POST 正确载荷', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);
    const card = await screen.findByTestId('self-date-list');
    expect(card.textContent).toContain('主动发起');
    await user.type(withinCard(card, '例如：她的生日'), '看雪');
    fireEvent.change(withinCard(card, '月'), { target: { value: '12' } });
    fireEvent.change(withinCard(card, '日'), { target: { value: '1' } });
    await user.click(withinCard(card, '记下这个日子'));
    await waitFor(() => expect(posted).toMatchObject({ title: '看雪', month: 12, day: 1 }));
  });

  it('启停纪念日：PATCH enabled=false', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);
    const card = await screen.findByTestId('self-date-list');
    await screen.findByText('她的生日');
    await user.click(withinCard(card, '停用'));
    await waitFor(() => expect(patched).toMatchObject({ enabled: false }));
  });

  it('时间线默认折叠，展开后显示条目', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);
    const timeline = await screen.findByTestId('self-timeline');
    expect(screen.queryByTestId('self-timeline-item')).toBeNull();
    await user.click(withinCard(timeline, '展开'));
    expect(await screen.findByTestId('self-timeline-item')).toBeTruthy();
    expect(timeline.textContent).toContain('记下了「她的生日」');
  });

  it('她了解到的近况：跨助手会话以只读卡片展示', async () => {
    renderWithProviders(<SelfPanel />);
    const card = await screen.findByTestId('self-operator-card');
    expect(card.textContent).toContain('雪团');
    expect(card.textContent).toContain('学 Python');
    expect(card.textContent).toContain('已过基础语法');
  });

  it('自我记忆关闭时：提示主动发起失效，日期列表标注提醒关闭', async () => {
    overviewOverride = {
      ...OVERVIEW,
      settings: {
        ...OVERVIEW.settings,
        selfMemoryEnabled: false,
        selfInitiativeEnabled: true,
      },
    };
    renderWithProviders(<SelfPanel />);
    expect(await screen.findByTestId('self-memory-off')).toBeTruthy();
    // 主动搭话是开着的：提示必须归因到自我记忆，而不是语音域开关
    expect(screen.queryByTestId('self-proactive-off')).toBeNull();
    const card = await screen.findByTestId('self-date-list');
    expect(card.textContent).toContain('开启「自我记忆」');
  });

  it('时间线重新展开回到第一页：面板停留期间的新条目不会丢', async () => {
    timelineHandler = (url) => {
      const offset = Number(new URL(url, 'http://localhost').searchParams.get('offset'));
      return offset === 0
        ? {
            entries: [
              {
                id: 'date:9',
                kind: 'date',
                at: '2026-11-20T00:00:00.000Z',
                title: '第一页',
                refKind: 'date',
                refId: '9',
              },
            ],
            total: 2,
            nextOffset: 1,
          }
        : {
            entries: [
              {
                id: 'memory:2',
                kind: 'memory',
                at: '2026-11-10T00:00:00.000Z',
                title: '第二页',
                refKind: 'memory',
                refId: '2',
              },
            ],
            total: 2,
            nextOffset: null,
          };
    };
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);
    const timeline = await screen.findByTestId('self-timeline');
    await user.click(withinCard(timeline, '展开'));
    expect(await screen.findByText('第一页')).toBeTruthy();
    await user.click(await screen.findByTestId('self-timeline-more'));
    expect(await screen.findByText('第二页')).toBeTruthy();
    await user.click(withinCard(timeline, '收起'));
    await user.click(withinCard(timeline, '展开'));
    await waitFor(() => expect(screen.queryByText('第二页')).toBeNull());
    expect(screen.getByText('第一页')).toBeTruthy();
  });
});
