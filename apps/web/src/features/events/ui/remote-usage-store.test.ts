import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiGet } = vi.hoisted(() => ({ apiGet: vi.fn() }));

vi.mock('@/lib/api/client', () => ({
  apiGet,
  apiPost: vi.fn(),
}));

import { RemoteEventUsageStore } from './remote-usage-store';

describe('RemoteEventUsageStore.hydrate', () => {
  beforeEach(() => {
    apiGet.mockReset();
  });

  it('B-107：assistantId 为空时不请求用量快照', async () => {
    const store = new RemoteEventUsageStore('');
    await store.hydrate();
    expect(apiGet).not.toHaveBeenCalled();
  });

  it('有 assistantId 时按日界正常拉取', async () => {
    apiGet.mockResolvedValue({ assistantId: 'a1', dateKey: '2026-12-05', items: [] });
    const store = new RemoteEventUsageStore('a1', () => '2026-12-05');
    await store.hydrate();
    expect(apiGet).toHaveBeenCalledWith(
      '/api/events/usage?assistantId=a1&dateKey=2026-12-05',
    );
  });
});
