// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkflowView } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { FlowsListPage } from '../flows-list-page';

const api = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPatch: vi.fn(),
  apiDelete: vi.fn(),
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    apiGet: api.apiGet,
    apiPost: api.apiPost,
    apiPatch: api.apiPatch,
    apiDelete: api.apiDelete,
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const WF: WorkflowView = {
  id: 'wf1',
  name: '日报汇总',
  description: '每日汇总',
  icon: 'workflow',
  color: '',
  status: 'draft',
  currentVersion: 1,
  publishedVersion: null,
  createdAt: '2027-01-03T00:00:00.000Z',
  updatedAt: '2027-01-03T00:00:00.000Z',
  lastRunAt: null,
};

/**
 * UX-04（2027-01-03）：流程卡编辑/删除按钮此前仅 hover 才显示（opacity-0），
 * 键盘聚焦时不可见且缺少 aria-label；现改为常驻低透明度 + hover/focus-within 全量显示，
 * 并补齐「编辑流程 {name}」「删除流程 {name}」可访问名称。
 */
describe('流程列表卡片操作可访问性（UX-04）', () => {
  beforeEach(() => {
    api.apiGet.mockReset();
    api.apiPost.mockReset();
    api.apiPatch.mockReset();
    api.apiDelete.mockReset();
    api.apiGet.mockImplementation((url: string) =>
      Promise.resolve(url === '/api/flows' ? [WF] : []),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('编辑/删除按钮常驻可见、带可访问名称；键盘聚焦 Enter 打开编辑弹窗', async () => {
    const user = userEvent.setup();
    renderWithProviders(<FlowsListPage />);

    await screen.findByTestId('flow-card-wf1');
    const actions = screen.getByTestId('flow-actions-wf1');
    expect(actions.className).not.toMatch(/(^|\s)opacity-0(\s|$)/);
    expect(actions.className).toContain('group-hover:opacity-100');
    expect(actions.className).toContain('group-focus-within:opacity-100');

    const edit = screen.getByRole('button', { name: '编辑流程 日报汇总' });
    const remove = screen.getByRole('button', { name: '删除流程 日报汇总' });
    expect(edit).toBeVisible();
    expect(remove).toBeVisible();
    expect(edit).toHaveAttribute('title', '编辑信息');
    expect(remove).toHaveAttribute('title', '删除');

    edit.focus();
    expect(edit).toHaveFocus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('编辑工作流信息');
    expect(screen.getByLabelText('名称')).toHaveValue('日报汇总');
  });

  it('删除按钮键盘可触发确认弹窗，取消不调用删除接口', async () => {
    const user = userEvent.setup();
    renderWithProviders(<FlowsListPage />);

    await screen.findByTestId('flow-card-wf1');
    const remove = screen.getByRole('button', { name: '删除流程 日报汇总' });
    remove.focus();
    expect(remove).toHaveFocus();
    await user.keyboard('{Enter}');

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('删除工作流');
    expect(dialog).toHaveTextContent('日报汇总');
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(api.apiDelete).not.toHaveBeenCalled();
  });
});
