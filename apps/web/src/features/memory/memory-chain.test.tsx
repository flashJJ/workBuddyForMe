// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { MemoryChain } from './memory-chain';

vi.mock('@/lib/api/client', () => ({
  apiGet: vi.fn(async () => [
    {
      id: '1',
      version: 1,
      content: '用户住在北京',
      status: 'superseded',
      validFrom: '2025-01-01T00:00:00.000Z',
      validTo: '2025-02-01T00:00:00.000Z',
      supersededBy: '2',
      createdAt: '2025-01-01T00:00:00.000Z',
    },
    {
      id: '2',
      version: 2,
      content: '用户住在上海',
      status: 'active',
      validFrom: '2025-02-01T00:00:00.000Z',
      validTo: null,
      supersededBy: null,
      createdAt: '2025-02-01T00:00:00.000Z',
    },
  ]),
}));

describe('v5.5 记忆版本链', () => {
  it('active 高亮，superseded 标注取代关系', async () => {
    renderWithProviders(<MemoryChain memoryId="2" />);

    const chain = await screen.findByTestId('memory-chain');
    const items = await screen.findAllByTestId('memory-chain-item');
    expect(items).toHaveLength(2);
    expect(items[0]).not.toHaveAttribute('data-active');
    expect(items[1]).toHaveAttribute('data-active', 'true');
    expect(chain.textContent).toContain('已被 #2 取代');
    expect(chain.textContent).toContain('当前生效');
    expect(chain.textContent).toContain('用户住在上海');
  });
});
