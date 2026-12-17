// @vitest-environment jsdom
import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { MotionAsset } from '@wbfm/shared/schemas';
import { MotionReviewDialog } from './dialog';

const apiPatch = vi.fn();
const apiGet = vi.fn();
vi.mock('@/lib/api/client', () => ({
  apiPatch: (...args: unknown[]) => apiPatch(...args),
  apiGet: (...args: unknown[]) => apiGet(...args),
}));
vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const motion: MotionAsset = {
  id: 'row-1', name: '动作 A', fileRef: 'motion-a.vrma', byteLength: 10,
  segment: 'single', mood: 'normal', createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  performance: {
    usage: 'gesture', reviewStatus: 'dynamic-passed', access: ['preview'],
    rigCompatibility: { vrm1: 'dynamic-passed' },
    license: { id: 'CC0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
  },
};

function renderDialog(onClose = vi.fn(), current: MotionAsset | null = motion) {
  const queryClient = new QueryClient();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MotionReviewDialog motion={current} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { ...view, rerenderWith(next: MotionAsset | null) {
    view.rerender(
      <QueryClientProvider client={queryClient}>
        <MotionReviewDialog motion={next} onClose={onClose} />
      </QueryClientProvider>,
    );
  } };
}

describe('MotionReviewDialog', () => {
  it('保存时只 PATCH 变化字段和 expectedUpdatedAt，成功后关闭', async () => {
    apiGet.mockResolvedValue({ catalog: { entries: [] } });
    apiPatch.mockResolvedValueOnce({ motion });
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderDialog(onClose);
    const story = screen.getByRole('checkbox', { name: 'story' });
    await user.click(story);
    await user.click(screen.getByTestId('motion-review-save'));
    await waitFor(() => expect(apiPatch).toHaveBeenCalledWith('/api/motions/row-1', {
      access: ['preview', 'story'],
      expectedUpdatedAt: motion.updatedAt,
    }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('保存冲突时显示错误且不关闭弹窗', async () => {
    apiGet.mockResolvedValue({ catalog: { entries: [] } });
    apiPatch.mockRejectedValueOnce(new Error('动作元数据已被其他操作更新，请刷新后重试'));
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderDialog(onClose);
    await user.click(screen.getByRole('checkbox', { name: 'story' }));
    await user.click(screen.getByTestId('motion-review-save'));
    expect(await screen.findByRole('alert')).toHaveTextContent('已被其他操作更新');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('旧资产请求成功后不得关闭切换后的新弹窗', async () => {
    let resolvePatch: (value: unknown) => void = () => {};
    apiGet.mockResolvedValue({ catalog: { entries: [] } });
    apiPatch.mockReturnValueOnce(new Promise((resolve) => { resolvePatch = resolve; }));
    const onClose = vi.fn();
    const user = userEvent.setup();
    const view = renderDialog(onClose);
    await user.click(screen.getByRole('checkbox', { name: 'story' }));
    await user.click(screen.getByTestId('motion-review-save'));
    const other = { ...motion, id: 'row-2', name: '动作 B' };
    view.rerenderWith(other);
    resolvePatch({ motion });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/动作 B/)).toBeTruthy();
  });

  it('409 后重载最新资产，下一次保存使用新的 expectedUpdatedAt', async () => {
    apiGet.mockImplementation((path: string) => path.includes('/api/motions/row-1')
      ? Promise.resolve({ motion: { ...motion, updatedAt: '2026-01-03T00:00:00Z' } })
      : Promise.resolve({ catalog: { entries: [] } }));
    apiPatch.mockRejectedValueOnce(new Error('动作元数据已被其他操作更新'));
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole('checkbox', { name: 'story' }));
    await user.click(screen.getByTestId('motion-review-save'));
    await user.click(await screen.findByTestId('motion-review-reload'));
    await user.click(screen.getByTestId('motion-review-save'));
    await waitFor(() => expect(apiPatch).toHaveBeenLastCalledWith('/api/motions/row-1',
      expect.objectContaining({ expectedUpdatedAt: '2026-01-03T00:00:00Z' })));
  });

  it('目录加载中显示占位，Escape 关闭后焦点归还触发按钮', async () => {
    let releaseCatalog!: (value: { catalog: { entries: never[] } }) => void;
    const pendingCatalog = new Promise<{ catalog: { entries: never[] } }>((resolve) => {
      releaseCatalog = resolve;
    });
    apiGet.mockReturnValue(pendingCatalog);
    function Harness() {
      const [current, setCurrent] = React.useState<MotionAsset | null>(null);
      return (
        <>
          <button data-testid="review-trigger" onClick={() => setCurrent(motion)}>打开评审</button>
          <MotionReviewDialog motion={current} onClose={() => setCurrent(null)} />
        </>
      );
    }
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    const trigger = screen.getByTestId('review-trigger');
    await user.click(trigger);
    expect(screen.getByTestId('motion-review-playability').textContent).toContain('目录加载中');
    releaseCatalog({ catalog: { entries: [] } });
    await waitFor(() => expect(screen.getByTestId('motion-review-playability').textContent)
      .not.toContain('目录加载中'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('motion-review-dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});
