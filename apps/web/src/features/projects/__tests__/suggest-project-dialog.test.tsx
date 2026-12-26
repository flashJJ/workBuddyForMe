// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { SuggestProjectDialog } from '../suggest-project-dialog';

const apiPost = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiPost };
});

function renderDialog(overrides: Partial<ComponentProps<typeof SuggestProjectDialog>> = {}) {
  const onOpenChange = vi.fn();
  const onAdoptExisting = vi.fn(async () => true);
  const onCreateAndAdopt = vi.fn(async () => true);
  renderWithProviders(
    <SuggestProjectDialog
      open
      conversationId="c1"
      conversationTitle="论文修改"
      onOpenChange={onOpenChange}
      onAdoptExisting={onAdoptExisting}
      onCreateAndAdopt={onCreateAndAdopt}
      {...overrides}
    />,
  );
  return { onOpenChange, onAdoptExisting, onCreateAndAdopt };
}

afterEach(() => vi.clearAllMocks());

describe('v7.43 SuggestProjectDialog', () => {
  it('existing：打开时只读请求建议，点击「归入此项目」才采纳并关闭', async () => {
    apiPost.mockResolvedValueOnce({
      suggestion: {
        decision: 'existing',
        projectId: 'p1',
        projectName: '论文项目',
        confidence: 0.85,
        reason: '主题一致',
      },
    });
    const user = userEvent.setup();
    const { onOpenChange, onAdoptExisting, onCreateAndAdopt } = renderDialog();

    expect(await screen.findByTestId('suggest-project-result')).toHaveAttribute(
      'data-decision',
      'existing',
    );
    expect(apiPost).toHaveBeenCalledTimes(1);
    expect(apiPost).toHaveBeenCalledWith('/api/conversations/c1/suggest-project', {});
    expect(screen.getByTestId('suggest-project-name')).toHaveTextContent('论文项目');
    expect(screen.getByText(/置信度：85%/)).toBeInTheDocument();
    expect(onAdoptExisting).not.toHaveBeenCalled();
    expect(onCreateAndAdopt).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('suggest-project-adopt-existing'));
    await waitFor(() => expect(onAdoptExisting).toHaveBeenCalledWith('c1', 'p1'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onCreateAndAdopt).not.toHaveBeenCalled();
  });

  it('new：展示草稿与边界说明，点击「新建并归入」才创建', async () => {
    apiPost.mockResolvedValueOnce({
      suggestion: {
        decision: 'new',
        draft: { name: '播客项目', emoji: '🎙️', description: '播客策划' },
        confidence: 0.7,
        reason: '新主题',
      },
    });
    const user = userEvent.setup();
    const { onOpenChange, onAdoptExisting, onCreateAndAdopt } = renderDialog();

    expect(await screen.findByTestId('suggest-project-new-note')).toHaveTextContent('只是草稿');
    expect(screen.getByTestId('suggest-project-name')).toHaveTextContent('🎙️ 播客项目');
    expect(onCreateAndAdopt).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('suggest-project-create-and-move'));
    await waitFor(() =>
      expect(onCreateAndAdopt).toHaveBeenCalledWith('c1', {
        name: '播客项目',
        emoji: '🎙️',
        description: '播客策划',
      }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onAdoptExisting).not.toHaveBeenCalled();
  });

  it('none：展示原因且不出现采纳 / 新建按钮', async () => {
    apiPost.mockResolvedValueOnce({
      suggestion: { decision: 'none', confidence: 0.2, reason: '会话内容不足' },
    });
    renderDialog();
    expect(await screen.findByTestId('suggest-project-none')).toHaveTextContent('暂无可靠建议');
    expect(screen.queryByTestId('suggest-project-adopt-existing')).toBeNull();
    expect(screen.queryByTestId('suggest-project-create-and-move')).toBeNull();
  });

  it('error：展示不可用提示，重试后恢复建议', async () => {
    apiPost.mockRejectedValueOnce(new Error('network'));
    apiPost.mockResolvedValueOnce({
      suggestion: { decision: 'none', confidence: 0.1, reason: '重试后仍无建议' },
    });
    const user = userEvent.setup();
    renderDialog();
    expect(await screen.findByTestId('suggest-project-error')).toHaveTextContent(
      'AI 建议暂不可用',
    );
    await user.click(screen.getByTestId('suggest-project-retry'));
    expect(await screen.findByTestId('suggest-project-none')).toBeInTheDocument();
    expect(apiPost).toHaveBeenCalledTimes(2);
  });
});
