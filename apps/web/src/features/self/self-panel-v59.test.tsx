// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SelfMemory, SelfProfile, SelfStrategy } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { SelfPanel } from './self-panel';

// v5.19：自我面板内嵌「回到原对话」入口，需要 Next 路由上下文
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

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

const OVERVIEW = {
  profile: makeProfile(),
  counts: { memories: 1, candidates: 0, desires: 0, strategies: 1 },
  temporal: {
    daysTogether: 12,
    lastChatAt: null,
    nextDate: null,
    weekly: { memories: 0, milestones: 0, initiatives: 0, replies: 0 },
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

function makeMemory(id: string, content: string): SelfMemory {
  return {
    id,
    selfKey: 'vrm:builtin:xuetuan',
    kind: 'experience',
    content,
    importance: 0.6,
    confidence: 0.7,
    status: 'active',
    source: 'extract',
    sourceConversationId: null,
    sourceMessageId: null,
    subjectKey: null,
    occurredAt: null,
    recallCount: 0,
    lastRecalledAt: null,
    reviewRequired: false,
    createdAt: '2026-01-02T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  };
}

function makeStrategy(): SelfStrategy {
  return {
    id: '7',
    selfKey: 'vrm:builtin:xuetuan',
    domain: 'timing',
    key: 'timing:quiet',
    statement: '他忙时我先安静。',
    confidence: 0.6,
    trials: 3,
    successes: 2,
    status: 'active',
    lastUsedAt: null,
    lastOutcomeAt: null,
    locked: false,
    editedAt: null,
    createdAt: '2026-01-02T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  };
}

function ok(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('她的自我面板 v5.9（导入、搜索、策略编辑）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  function baseMock(handler: (url: string, init?: RequestInit) => Response | null = () => null) {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      // 用例自己的桩优先，避免被默认空列表吞掉
      const custom = handler(url, init);
      if (custom) return custom;
      if (url === '/api/self') return ok(OVERVIEW);
      if (url.startsWith('/api/self/memories')) return ok({ memories: [], total: 0, nextOffset: null });
      if (url.startsWith('/api/self/desires')) return ok({ desires: [] });
      if (url === '/api/self/dates') return ok({ dates: [] });
      if (url.startsWith('/api/self/timeline')) return ok({ entries: [], total: 0, nextOffset: null });
      if (url === '/api/self/reflections') return ok({ reflections: [] });
      if (url.startsWith('/api/self/strategies')) return ok({ strategies: [] });
      if (url === '/api/self/events') return ok({ events: [] });
      if (url === '/api/voice/settings') return ok({ proactiveEnabled: true });
      if (url === '/api/voice/models/status') return ok({});
      return ok({});
    });
  }

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => vi.unstubAllGlobals());

  it('从旧形象导入：显示摘要，确认后 POST 整份文件', async () => {
    const payload = {
      format: 'wbfm-self-export',
      version: 1,
      self: { selfKey: 'vrm:builtin:old', displayName: '旧她' },
      memories: [{ kind: 'experience', content: '我记得那晚。', status: 'active' }],
      desires: [{ kind: 'want', content: '想知道他睡够没。' }],
      strategies: [],
    };
    baseMock((url, init) => {
      if (url === '/api/self/import' && init?.method === 'POST') {
        return ok({
          result: {
            sourceSelfKey: 'vrm:builtin:old',
            imported: { memories: 1, desires: 1, strategies: 0, dates: 1 },
            skipped: { memories: 0, desires: 0, strategies: 0, dates: 0 },
            profileUpdated: false,
          },
        });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);

    const file = new File([JSON.stringify(payload)], 'self.json', { type: 'application/json' });
    // jsdom 的 File 未实现 text()，补一个仅供本用例使用的实现
    Object.defineProperty(file, 'text', { value: async () => JSON.stringify(payload) });
    // 隐藏的 file input 不接受 userEvent 点击，直接投递 change
    fireEvent.change(await screen.findByTestId('self-import-file'), { target: { files: [file] } });

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('旧她');
    expect(dialog).toHaveTextContent('记忆 1 条');
    await user.click(within(dialog).getByRole('button', { name: '开始导入' }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => url === '/api/self/import');
      expect(call).toBeTruthy();
      expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual(payload);
    });
  });

  it('搜索记忆：输入后带 search 参数重新查询', async () => {
    baseMock((url) => {
      if (url.startsWith('/api/self/memories')) {
        return ok({ memories: [makeMemory('1', '我陪他改 bug 到深夜。')], total: 1, nextOffset: null });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);

    const search = await screen.findByTestId('self-memory-search');
    await user.type(search, 'bug');
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('search=bug'),
        expect.anything(),
      ),
    );
  });

  it('加载更多：点击后用 offset 取下一页并追加', async () => {
    baseMock((url) => {
      if (url.includes('offset=2')) {
        return ok({ memories: [makeMemory('3', '第三页的一条。')], total: 3, nextOffset: null });
      }
      if (url.startsWith('/api/self/memories')) {
        return ok({
          memories: [makeMemory('1', '第一条。'), makeMemory('2', '第二条。')],
          total: 3,
          nextOffset: 2,
        });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);

    await user.click(await screen.findByTestId('self-memory-more'));
    await waitFor(() => expect(screen.getByText('第三页的一条。')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('offset=2'),
      expect.anything(),
    );
  });

  it('策略编辑：保存后 PATCH 带 statement', async () => {
    baseMock((url, init) => {
      if (url.startsWith('/api/self/strategies') && init?.method === 'PATCH') {
        return ok({ strategy: { ...makeStrategy(), statement: '用户改过的做法。', locked: true } });
      }
      if (url.startsWith('/api/self/strategies')) {
        return ok({ strategies: [makeStrategy()] });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWithProviders(<SelfPanel />);

    await user.click(await screen.findByTestId('self-strategy-edit'));
    const input = screen.getByTestId('self-strategy-input');
    await user.clear(input);
    await user.type(input, '用户改过的做法。');
    await user.click(screen.getByTestId('self-strategy-save'));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => url === '/api/self/strategies/7' && (init as RequestInit)?.method === 'PATCH',
      );
      expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual({
        statement: '用户改过的做法。',
      });
    });
  });
});
