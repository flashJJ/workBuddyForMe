// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiGet, apiPost } from '@/lib/api/client';
import { useGeneratedScripts } from './use-generated-scripts';

vi.mock('@/lib/api/client', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}));

const VIEW = {
  scenes: [],
  sceneMeta: {},
  usage: { date: '2026-12-21', calls: 1, tokens: 100, callLimit: 5, tokenLimit: 50000 },
  story: null,
  schedule: { enabled: true, perDay: 5, runsToday: 1, windowHour: 8 },
};

describe('useGeneratedScripts 刷新节奏（v7.8 剧场修复）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(apiGet).mockReset().mockResolvedValue(VIEW);
    vi.mocked(apiPost).mockReset().mockResolvedValue({ ...VIEW, triggered: false, reason: 'not-due', issues: [] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('每秒级等待之外每分钟轻量刷新一次队列，服务端新生成的场景能及时进入桌宠窗', async () => {
    const { unmount } = renderHook(() => useGeneratedScripts(true));
    await act(async () => { await Promise.resolve(); });
    expect(apiGet).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
    });
    expect(apiGet).toHaveBeenCalledTimes(2);

    unmount();
    await act(async () => {
      vi.advanceTimersByTime(180_000);
      await Promise.resolve();
    });
    expect(apiGet).toHaveBeenCalledTimes(2);
  });
});
