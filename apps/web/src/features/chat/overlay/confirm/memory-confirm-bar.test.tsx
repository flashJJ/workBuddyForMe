// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { MemoryConfirmBar } from './memory-confirm-bar';

const apiGet = vi.fn(async () => ({
  assistantId: 'a1',
  rules: [
    {
      id: 'm1',
      content: '部署前先跑迁移',
      confidence: 0.9,
      evidence: [{ type: 'message', refId: 'msg1', excerpt: '先跑迁移' }],
    },
  ],
  reviews: [
    {
      id: 'r1',
      action: 'correct',
      path: '/memory/topics/deploy.md',
      summary: '补充迁移步骤',
    },
  ],
}));
const apiPost = vi.fn(async () => ({}));

vi.mock('@/lib/api/client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...(args as [])),
  apiPost: (...args: unknown[]) => apiPost(...(args as [])),
  apiPatch: vi.fn(async () => ({})),
  apiDelete: vi.fn(async () => ({})),
}));

describe('v5.5 对话内待确认卡片', () => {
  it('默认折叠；查询只用会话 id；操作走 verify 与带 assistantId 的复核路由', async () => {
    renderWithProviders(<MemoryConfirmBar conversationId="c1" streaming={false} />);

    const bar = await screen.findByTestId('memory-confirm-bar');
    expect(bar).toBeInTheDocument();
    expect(apiGet).toHaveBeenCalledWith(
      expect.stringContaining('/api/memories/pending?conversationId=c1'),
    );
    // 默认折叠：规则与复核正文不直接展开
    expect(screen.queryByTestId('memory-confirm-rule')).toBeNull();
    expect(screen.queryByTestId('memory-confirm-review')).toBeNull();

    await userEvent.click(screen.getByTestId('memory-confirm-toggle'));
    expect(await screen.findByTestId('memory-confirm-rule')).toBeInTheDocument();
    expect(await screen.findByTestId('memory-confirm-review')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/api/memories/m1/verify', {
        status: 'confirmed',
      }),
    );

    await userEvent.click(screen.getByRole('button', { name: '通过' }));
    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith(
        expect.stringContaining('/api/memories/workspace/reviews/r1?assistantId=a1'),
        { status: 'approved' },
      ),
    );
  });
});
