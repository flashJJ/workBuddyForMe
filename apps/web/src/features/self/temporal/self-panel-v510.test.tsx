// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SelfDateView, SelfProfile } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { SelfPanel } from '../self-panel';
import { SelfReviewCard } from './self-review-card';

function makeProfile(): SelfProfile {
  return {
    id: '1',
    selfKey: 'vrm:builtin:xuetuan',
    displayName: '雪团',
    selfReference: '我',
    origin: '我是从一张设定卡里醒过来的。',
    narrative: '我是雪团。',
    narrativeVersion: 2,
    traits: [],
    likes: [],
    dislikes: [],
    boundaries: [],
    status: 'active',
    originStoryAt: '2026-01-01T00:00:00.000Z',
    lastReflectedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  };
}

const DATE: SelfDateView = {
  id: '9',
  selfKey: 'vrm:builtin:xuetuan',
  kind: 'birthday',
  title: '她的生日',
  month: 12,
  day: 1,
  year: 2024,
  leadDays: 1,
  enabled: true,
  lastAnnouncedOn: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  daysUntil: 3,
  ordinal: 3,
  nextOn: '2026-12-01',
};

const OVERVIEW = {
  profile: makeProfile(),
  counts: { memories: 0, candidates: 0, desires: 0, strategies: 0 },
  settings: {
    selfMemoryEnabled: true,
    selfReflectEnabled: true,
    selfIdleExpressionEnabled: true,
    selfInitiativeEnabled: false,
    selfInitiativeDailyLimit: 3,
    selfInitiativeMinGapMinutes: 180,
  },
  temporal: {
    daysTogether: 45,
    lastChatAt: null,
    nextDate: DATE,
    weekly: { memories: 2, milestones: 1, initiatives: 3, replies: 2 },
  },
};

function ok(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('她的自我面板 v5.10（这一周、纪念日、时间线）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let posted: unknown = null;
  let patched: unknown = null;

  beforeEach(() => {
    posted = null;
    patched = null;
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/self') return ok(OVERVIEW);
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
});

function withinCard(root: HTMLElement, text: string): HTMLInputElement | HTMLButtonElement {
  const element = Array.from(root.querySelectorAll('input,button')).find((node) => {
    const input = node as HTMLInputElement;
    return input.placeholder === text || node.textContent?.trim() === text;
  });
  if (!element) throw new Error(`找不到控件：${text}`);
  return element as HTMLInputElement | HTMLButtonElement;
}
