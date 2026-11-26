// @vitest-environment jsdom
import * as React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { WorkspacePanel } from './workspace-panel';

const TREE = [
  {
    path: '/memory/global.md',
    title: '仪表盘',
    kind: 'dashboard',
    sizeBytes: 10,
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    path: '/memory/topics/deploy.md',
    title: '部署',
    kind: 'page',
    sizeBytes: 8,
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const PAGE = {
  id: '1',
  assistantId: 'a1',
  path: '/memory/topics/deploy.md',
  title: '部署',
  kind: 'page',
  content: '# 部署',
  contentHash: 'h1',
  version: 1,
  status: 'active',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  lastIndexedAt: null,
};

const REVIEW = {
  id: '9',
  assistantId: 'a1',
  action: 'correct',
  path: '/memory/topics/deploy.md',
  payload: { confidence: 0.5 },
  status: 'pending',
  createdAt: '2026-01-01T00:00:00.000Z',
  expiresAt: '2026-01-02T00:00:00.000Z',
  resolvedAt: null,
  resolvedBy: null,
};

const STATS = {
  total: 0,
  active: 0,
  archived: 0,
  superseded: 0,
  supersededRatio: 0,
  recallTotal: 0,
  zeroRecallRate: 0,
  userCorrections: 0,
  workspaceFiles: 2,
  workspacePendingReviews: 1,
};

const state = vi.hoisted(() => ({
  putBody: null as unknown,
  putPath: '',
  reviewBody: null as unknown,
  reviewPath: '',
}));

const reviewState: { reviews: unknown[] } = { reviews: [] };

/** 网络层走 API client 桩：门禁禁止新增 fetch stub，相对路径在 Node fetch 下也无法直连 */
vi.mock('@/lib/api/client', () => ({
  ApiClientError: class extends Error {},
  withManagedHeaders: () => ({}),
  apiGet: vi.fn(async (path: string) => {
    if (path.startsWith('/api/assistants')) return [{ id: 'a1', name: '小助手' }];
    if (path.startsWith('/api/settings')) {
      return {
        memoryWorkspaceEnabled: true,
        memoryWorkspaceDreamingEnabled: true,
        memoryWorkspaceAutoApproveT1: true,
        memoryWorkspaceT1ReviewHours: 24,
      };
    }
    if (path.startsWith('/api/memories/stats')) return STATS;
    if (path.startsWith('/api/memories/workspace/tree')) return TREE;
    if (path.startsWith('/api/memories/workspace/page')) return PAGE;
    if (path.startsWith('/api/memories/workspace/history')) {
      return [
        {
          id: 'r1',
          nodeId: '1',
          version: 1,
          content: '# 部署',
          contentHash: 'h1',
          actor: 'dream',
          runId: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ];
    }
    if (path.startsWith('/api/memories/workspace/reviews')) {
      return reviewState.reviews.length > 0 ? reviewState.reviews : [REVIEW];
    }
    if (path.startsWith('/api/memories/workspace/digest')) {
      return {
        assistantId: 'a1',
        since: '2026-01-01T00:00:00.000Z',
        counts: { workspace_update: 1 },
        pendingReviews: [REVIEW],
        lastDream: null,
      };
    }
    if (path.startsWith('/api/memories/workspace/events')) {
      return [
        {
          id: 'e1',
          assistantId: 'a1',
          nodeId: '1',
          path: '/memory/topics/deploy.md',
          action: 'workspace_update',
          actor: 'dream',
          runId: null,
          before: { version: 1 },
          after: { version: 2 },
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ];
    }
    return null;
  }),
  apiPut: vi.fn(async (path: string, body: unknown) => {
    state.putBody = body;
    state.putPath = path;
    return { ...PAGE, content: '# 部署 v2', version: 2 };
  }),
  apiPost: vi.fn(async (path: string, body: unknown) => {
    if (path.includes('/reviews/')) {
      state.reviewBody = body;
      state.reviewPath = path;
    }
    return { ...REVIEW, status: 'approved' };
  }),
  apiDelete: vi.fn(async () => ({})),
}));

describe('记忆工作区面板（v5.3 M5）', () => {
  beforeEach(() => {
    reviewState.reviews = [REVIEW];
    state.reviewBody = null;
    state.reviewPath = '';
    state.putBody = null;
    state.putPath = '';
  });

  it('目录、复核与摘要可见，批准复核发送 approved', async () => {
    renderWithProviders(<WorkspacePanel />);

    expect(await screen.findByText('记忆工作区')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '仪表盘' })).toBeInTheDocument();
    expect(await screen.findByText('待复核 1')).toBeInTheDocument();
    expect(await screen.findByText(/更新 1/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '通过' }));
    await waitFor(() => {
      expect(state.reviewBody).toEqual({ status: 'approved' });
    });
    // 复核路由要求显式 assistantId，缺失会 422
    expect(state.reviewPath).toContain('assistantId=a1');
  });

  it('T2 复核展示标识，通过前必须二次确认', async () => {
    reviewState.reviews = [
      {
        ...REVIEW,
        action: 'bulk',
        path: '/memory/topics/merged.md',
        payload: {
          paths: ['/memory/topics/a.md', '/memory/topics/b.md', '/memory/topics/c.md'],
          targetPath: '/memory/topics/merged.md',
        },
      },
    ];
    renderWithProviders(<WorkspacePanel />);

    expect(await screen.findByTestId('workspace-review-t2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '通过' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('确认高风险操作');
    expect(state.reviewBody).toBeNull();

    await userEvent.click(within(dialog).getByRole('button', { name: '通过' }));
    await waitFor(() => expect(state.reviewBody).toEqual({ status: 'approved' }));
  });

  it('v5.5 约束复核展示正文，T2 二次确认后提交 approved', async () => {
    reviewState.reviews = [
      {
        ...REVIEW,
        action: 'constraint',
        path: null,
        payload: { kind: 'constraint', content: '用户对花生过敏' },
      },
    ];
    renderWithProviders(<WorkspacePanel />);

    expect(await screen.findByText('用户对花生过敏')).toBeInTheDocument();
    expect(await screen.findByTestId('workspace-review-t2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '通过' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('用户对花生过敏');
    expect(state.reviewBody).toBeNull();

    await userEvent.click(within(dialog).getByRole('button', { name: '通过' }));
    await waitFor(() => expect(state.reviewBody).toEqual({ status: 'approved' }));
  });

  it('批量合并入口打开对话框并提示至少 3 页', async () => {
    renderWithProviders(<WorkspacePanel />);

    await userEvent.click(await screen.findByRole('button', { name: '批量合并' }));
    expect(await screen.findByText('批量合并页面')).toBeInTheDocument();
    expect(screen.getByText('至少选择 3 个页面')).toBeInTheDocument();
  });

  it('选择页面后可编辑并保存，PUT 携带 expectedVersion', async () => {
    renderWithProviders(<WorkspacePanel />);

    await userEvent.click(await screen.findByRole('button', { name: '部署' }));
    const editor = await screen.findByLabelText('编辑');
    expect((editor as HTMLTextAreaElement).value).toBe('# 部署');

    await userEvent.clear(editor);
    await userEvent.type(editor, '# 部署 v2');
    await userEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(state.putBody).toEqual({
        path: '/memory/topics/deploy.md',
        content: '# 部署 v2',
        expectedVersion: 1,
      });
    });
    expect(state.putPath).toContain('assistantId=a1');
  });
});
