// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProjectBatchSuggestionResult } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { BatchSuggestProjectDialog } from '../batch-suggest-project-dialog';

const apiPost = vi.hoisted(() => vi.fn());
const apiPatch = vi.hoisted(() => vi.fn());
const apiDelete = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiPost, apiPatch, apiDelete };
});

const RESULT: ProjectBatchSuggestionResult = {
  items: [
    {
      conversationId: 'c1',
      title: '论文会话',
      suggestion: {
        decision: 'existing',
        projectId: 'p1',
        projectName: '论文项目',
        confidence: 0.8,
        reason: '主题一致',
      },
    },
    {
      conversationId: 'c2',
      title: '播客选题',
      suggestion: {
        decision: 'new',
        draft: { name: '播客项目', emoji: '🎙️', description: '播客策划' },
        confidence: 0.7,
        reason: '没有匹配项目',
      },
    },
    {
      conversationId: 'c3',
      title: '日常闲聊',
      suggestion: { decision: 'none', confidence: 0.2, reason: '信息不足' },
    },
  ],
};

afterEach(() => vi.clearAllMocks());

describe('v7.47 BatchSuggestProjectDialog', () => {
  it('打开只读获取清单，逐条显式采纳 / 新建并移除，不发出其他写请求', async () => {
    apiPost.mockResolvedValueOnce(RESULT);
    const user = userEvent.setup();
    const onAdoptExisting = vi.fn(async () => true);
    const onCreateAndAdopt = vi.fn(async () => true);
    renderWithProviders(
      <BatchSuggestProjectDialog
        open
        onOpenChange={vi.fn()}
        onAdoptExisting={onAdoptExisting}
        onCreateAndAdopt={onCreateAndAdopt}
      />,
    );

    expect(screen.getByTestId('batch-suggest-project-dialog')).toBeInTheDocument();
    expect(await screen.findByTestId('batch-suggest-item-c1')).toHaveTextContent('论文项目');
    expect(apiPost).toHaveBeenCalledWith('/api/conversations/suggest-project-batch', {});
    expect(screen.getByTestId('batch-suggest-item-c3')).toHaveTextContent('暂无可靠建议');
    expect(screen.queryByTestId('batch-suggest-adopt-c3')).toBeNull();
    expect(screen.queryByTestId('batch-suggest-create-c3')).toBeNull();

    await user.click(screen.getByTestId('batch-suggest-adopt-c1'));
    expect(onAdoptExisting).toHaveBeenCalledWith('c1', 'p1');
    await waitFor(() => expect(screen.queryByTestId('batch-suggest-item-c1')).toBeNull());

    await user.click(screen.getByTestId('batch-suggest-create-c2'));
    expect(onCreateAndAdopt).toHaveBeenCalledWith('c2', {
      name: '播客项目',
      emoji: '🎙️',
      description: '播客策划',
    });
    await waitFor(() => expect(screen.queryByTestId('batch-suggest-item-c2')).toBeNull());
    expect(screen.getByTestId('batch-suggest-item-c3')).toBeInTheDocument();
    expect(apiPatch).not.toHaveBeenCalled();
    expect(apiDelete).not.toHaveBeenCalled();
  });

  it('失败显示错误并可重试，空清单显示空态', async () => {
    apiPost.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ items: [] });
    const user = userEvent.setup();
    renderWithProviders(
      <BatchSuggestProjectDialog
        open
        onOpenChange={vi.fn()}
        onAdoptExisting={vi.fn(async () => true)}
        onCreateAndAdopt={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByTestId('batch-suggest-error')).toHaveTextContent('暂不可用');
    await user.click(screen.getByTestId('batch-suggest-retry'));
    expect(await screen.findByTestId('batch-suggest-empty')).toBeInTheDocument();
    expect(apiPost).toHaveBeenCalledTimes(2);
  });
});
