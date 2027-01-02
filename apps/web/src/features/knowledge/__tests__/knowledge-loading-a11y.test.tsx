// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { KnowledgeBase } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { KnowledgePage } from '../knowledge-page';

const api = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPatch: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    apiGet: api.apiGet,
    apiPost: api.apiPost,
    apiPatch: api.apiPatch,
    apiPut: api.apiPut,
    apiDelete: api.apiDelete,
  };
});

const KB: KnowledgeBase = {
  id: 'kb1',
  name: '产品资料库',
  description: '产品文档',
  chunkSize: 500,
  chunkOverlap: 80,
  documentCount: 1,
  createdAt: '2027-01-03T00:00:00.000Z',
  updatedAt: '2027-01-03T00:00:00.000Z',
};

/**
 * 审计遗留收口（2027-01-03）：
 * - UX-01：知识库首屏加载先闪「空知识库」引导；
 * - UX-04：知识库行编辑/删除按钮 hover-only（hidden → display:none，键盘/触屏不可达）。
 */
describe('知识库首屏加载态与行操作可访问性（UX-01 / UX-04）', () => {
  beforeEach(() => {
    api.apiGet.mockReset();
    api.apiPost.mockReset();
    api.apiPatch.mockReset();
    api.apiPut.mockReset();
    api.apiDelete.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('首屏加载期间主区显示加载态而非空知识库引导；数据为空时才显示空态', async () => {
    let resolveBases!: (value: KnowledgeBase[]) => void;
    const pending = new Promise<KnowledgeBase[]>((resolve) => {
      resolveBases = resolve;
    });
    api.apiGet.mockImplementation((url: string) =>
      url === '/api/knowledge-bases' ? pending : Promise.resolve([]),
    );
    renderWithProviders(<KnowledgePage />);

    expect(await screen.findAllByTestId('spinner')).not.toHaveLength(0);
    expect(screen.getByTestId('knowledge-loading')).toBeInTheDocument();
    expect(screen.queryByText('还没有知识库')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '去新建' })).not.toBeInTheDocument();

    await act(async () => {
      resolveBases([]);
    });

    expect(await screen.findByText('还没有知识库')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByTestId('knowledge-loading')).not.toBeInTheDocument(),
    );
  });

  it('加载完成后显示真实库；编辑/删除按钮常驻渲染、带可访问名称并可聚焦触发编辑', async () => {
    api.apiGet.mockImplementation((url: string) =>
      Promise.resolve(url === '/api/knowledge-bases' ? [KB] : []),
    );
    const user = userEvent.setup();
    renderWithProviders(<KnowledgePage />);

    expect(await screen.findByRole('button', { name: /^产品资料库/ })).toBeInTheDocument();
    expect(screen.queryByText('还没有知识库')).not.toBeInTheDocument();
    expect(screen.queryByTestId('knowledge-loading')).not.toBeInTheDocument();

    const actions = screen.getByTestId('kb-row-actions-kb1');
    expect(actions.className).not.toMatch(/(^|\s)hidden(\s|$)/);
    expect(actions.className).not.toMatch(/(^|\s)opacity-0(\s|$)/);
    expect(actions.className).toContain('group-hover:opacity-100');
    expect(actions.className).toContain('group-focus-within:opacity-100');

    const edit = screen.getByRole('button', { name: '编辑 产品资料库' });
    const remove = screen.getByRole('button', { name: '删除 产品资料库' });
    expect(edit).toBeVisible();
    expect(remove).toBeVisible();

    // 键盘可达：按钮可聚焦，Enter 打开编辑对话框
    edit.focus();
    expect(edit).toHaveFocus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('编辑知识库');
    expect(screen.getByLabelText('名称')).toHaveValue('产品资料库');
  });
});
