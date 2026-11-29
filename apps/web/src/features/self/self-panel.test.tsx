// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SelfMemory, SelfProfile } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { SelfPanel } from './self-panel';

// v5.19：自我面板内嵌「回到原对话」入口，需要 Next 路由上下文
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

function makeProfile(partial: Partial<SelfProfile> = {}): SelfProfile {
  return {
    id: '1',
    selfKey: 'vrm:builtin:xuetuan',
    displayName: '雪团',
    selfReference: '我',
    origin: '我是从一张设定卡里醒过来的。',
    narrative: '我是雪团。我记得那些一起熬夜的晚上。',
    narrativeVersion: 2,
    traits: ['慢热'],
    likes: [],
    dislikes: [],
    boundaries: ['不半夜吵人'],
    status: 'active',
    originStoryAt: '2026-01-01T00:00:00.000Z',
    lastReflectedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    ...partial,
  };
}

const OVERVIEW = {
  profile: makeProfile(),
  counts: { memories: 3, candidates: 1, desires: 2, strategies: 1 },
  temporal: {
    daysTogether: 30,
    lastChatAt: null,
    nextDate: null,
    weekly: { memories: 1, milestones: 0, initiatives: 0, replies: 0 },
  },
  settings: {
    selfMemoryEnabled: true,
    selfReflectEnabled: true,
    selfIdleExpressionEnabled: true,
    selfInitiativeEnabled: false,
    selfInitiativeDailyLimit: 3,
    selfInitiativeMinGapMinutes: 180,
  },
};

function makeMemory(partial: Partial<SelfMemory> = {}): SelfMemory {
  return {
    id: '1',
    selfKey: 'vrm:builtin:xuetuan',
    kind: 'promise',
    content: '我答应过要少在他忙的时候插话。',
    importance: 0.6,
    confidence: 0.7,
    status: 'candidate',
    source: 'extract',
    sourceConversationId: null,
    sourceMessageId: null,
    subjectKey: 'promise:quiet',
    occurredAt: null,
    recallCount: 0,
    lastRecalledAt: null,
    reviewRequired: true,
    createdAt: '2026-01-02T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    ...partial,
  };
}

function ok(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('她的自我面板（M7）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  function mockFetch(
    handler: (url: string, init?: RequestInit) => Response | Promise<Response> = () => ok({}),
  ) {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/self') return ok(OVERVIEW);
      if (url.startsWith('/api/self/memories')) return ok({ memories: [], total: 0 });
      if (url.startsWith('/api/self/desires')) return ok({ desires: [] });
      if (url === '/api/self/dates') return ok({ dates: [] });
      if (url.startsWith('/api/self/timeline')) return ok({ entries: [], total: 0, nextOffset: null });
      if (url === '/api/self/reflections') return ok({ reflections: [] });
      if (url.startsWith('/api/self/strategies')) return ok({ strategies: [] });
      if (url === '/api/self/events') return ok({ events: [] });
      if (url === '/api/self/awaken') {
        return ok({ profile: OVERVIEW.profile, created: false, say: null });
      }
      if (url === '/api/voice/settings') return ok({ proactiveEnabled: false });
      if (url === '/api/voice/models/status') return ok({});
      if (url === '/api/settings') return ok({});
      return handler(url, init);
    });
  }

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    // 导出下载依赖 Blob URL，jsdom 未实现
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:self'),
      revokeObjectURL: vi.fn(),
    });
    // 下载用 <a download> 触发；jsdom 不支持真实导航
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => vi.unstubAllGlobals());

  it('展示档案、统计与当前叙事', async () => {
    mockFetch();
    renderWithProviders(<SelfPanel />);

    expect(await screen.findByText('她的自我')).toBeInTheDocument();
    const stats = await screen.findByTestId('self-stats');
    expect(stats.textContent).toContain('生效记忆');
    expect(stats.textContent).toContain('3');
    expect(screen.getByTestId('self-profile-name')).toHaveValue('雪团');
    expect(screen.getByText('我是雪团。我记得那些一起熬夜的晚上。')).toBeInTheDocument();
  });

  it('关闭自我记忆开关会 PUT 设置', async () => {
    mockFetch();
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);

    const toggle = await screen.findByTestId('self-toggle-memory');
    await user.click(toggle);

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) =>
          url === '/api/settings' && (init as RequestInit | undefined)?.method === 'PUT',
      );
      expect(call).toBeTruthy();
      expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual({
        selfMemoryEnabled: false,
      });
    });
    // 概览 settings 是快照：保存成功后开关必须立即反映新值
    expect(screen.getByTestId('self-toggle-memory')).not.toBeChecked();
  });

  it('确认候选记忆：PATCH 带 action=confirm 后刷新', async () => {
    // 候选列表：查询返回一条待确认
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/self') return ok(OVERVIEW);
      if (url.startsWith('/api/self/memories') && init?.method === 'PATCH') {
        return ok({ memory: makeMemory({ status: 'active', reviewRequired: false }) });
      }
      if (url.startsWith('/api/self/memories')) return ok({ memories: [makeMemory()], total: 1 });
      if (url.startsWith('/api/self/desires')) return ok({ desires: [] });
      if (url === '/api/self/dates') return ok({ dates: [] });
      if (url.startsWith('/api/self/timeline')) return ok({ entries: [], total: 0, nextOffset: null });
      if (url === '/api/self/reflections') return ok({ reflections: [] });
      if (url.startsWith('/api/self/strategies')) return ok({ strategies: [] });
      if (url === '/api/self/events') return ok({ events: [] });
      if (url === '/api/voice/settings') return ok({ proactiveEnabled: false });
      if (url === '/api/voice/models/status') return ok({});
      return ok({});
    });

    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);

    const list = await screen.findByTestId('self-memory-list');
    expect(
      await within(list).findByText('我答应过要少在他忙的时候插话。'),
    ).toBeInTheDocument();

    await user.click(within(list).getByTestId('self-memory-confirm'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) =>
          url === '/api/self/memories/1' &&
          (init as RequestInit | undefined)?.method === 'PATCH',
      );
      expect(call).toBeTruthy();
      expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual({ action: 'confirm' });
    });
  });

  it('重置危险区需要二次确认后才 POST', async () => {
    mockFetch((url, init) => {
      if (url === '/api/self/reset' && init?.method === 'POST') {
        return ok({ archivedMemories: 2, archivedDesires: 1, resetNarrative: true });
      }
      return ok({});
    });
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);

    await user.click(await screen.findByTestId('self-reset'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('重置她的自我');
    await user.click(within(dialog).getByRole('button', { name: '重置她的自我' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/self/reset',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });

  it('导出 JSON 走附件端点', async () => {
    mockFetch((url) => {
      if (url.startsWith('/api/self/export')) return new Response('{}', { status: 200 });
      return ok({});
    });
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);

    await user.click(await screen.findByTestId('self-export-json'));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/self/export?format=json',
        expect.anything(),
      ),
    );
  });
});
