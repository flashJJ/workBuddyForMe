// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { KnowledgeBase } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { KnowledgePage } from '../knowledge-page';

// check:msw 禁止新测试 stubGlobal('fetch')：在数据访问层（apiGet）注入假数据。
const { apiGetMock } = vi.hoisted(() => ({ apiGetMock: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet: apiGetMock };
});

vi.setConfig({ testTimeout: 20_000 });

function kb(id: string, name: string): KnowledgeBase {
  return {
    id,
    name,
    description: `${name} 描述`,
    chunkSize: 500,
    chunkOverlap: 80,
    documentCount: 0,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  };
}

const FIRST = kb('kb-first', '会议纪要');
const TARGET = kb('kb-target', 'E2E 跨域检索库');

describe('知识库深链（v4.18 全局检索 → /knowledge?kb=）', () => {
  beforeEach(() => {
    apiGetMock.mockReset();
  });

  it('initialKbId 命中时选中目标库而不是首库，且用户仍可切回其它库', async () => {
    apiGetMock.mockImplementation(async (url: string) =>
      url === '/api/knowledge-bases' ? [FIRST, TARGET] : [],
    );
    const user = userEvent.setup();
    renderWithProviders(<KnowledgePage initialKbId={TARGET.id} />);

    expect(await screen.findByRole('heading', { name: 'E2E 跨域检索库' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '会议纪要' })).toBeNull();

    // 应用深链后不再强制回目标库：用户点选首库应生效并保持
    const nav = within(screen.getByTestId('kb-sidebar'));
    // 侧栏里还有「编辑 会议纪要」「删除 会议纪要」按钮；导航项的可访问名以库名开头
    await user.click(nav.getByRole('button', { name: /^会议纪要/ }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: '会议纪要' })).toBeInTheDocument(),
    );
    expect(screen.queryByRole('heading', { name: 'E2E 跨域检索库' })).toBeNull();
  });

  it('客户端导航更换 initialKbId 时切换到新的目标库', async () => {
    apiGetMock.mockImplementation(async (url: string) =>
      url === '/api/knowledge-bases' ? [FIRST, TARGET] : [],
    );
    const view = renderWithProviders(<KnowledgePage initialKbId={TARGET.id} />);
    expect(await screen.findByRole('heading', { name: 'E2E 跨域检索库' })).toBeInTheDocument();

    view.rerender(<KnowledgePage initialKbId={FIRST.id} />);
    expect(await screen.findByRole('heading', { name: '会议纪要' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'E2E 跨域检索库' })).toBeNull();
  });

  it('列表缓存陈旧（目标库不在缓存）时主动刷新一次再应用深链目标', async () => {
    let calls = 0;
    apiGetMock.mockImplementation(async (url: string) => {
      if (url !== '/api/knowledge-bases') return [];
      calls += 1;
      // 首次返回 /chat 侧栏缓存里的旧列表（无目标库），刷新后包含目标库
      return calls === 1 ? [FIRST] : [FIRST, TARGET];
    });
    renderWithProviders(<KnowledgePage initialKbId={TARGET.id} />);

    expect(await screen.findByRole('heading', { name: 'E2E 跨域检索库' })).toBeInTheDocument();
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole('heading', { name: '会议纪要' })).toBeNull();
  });
});
