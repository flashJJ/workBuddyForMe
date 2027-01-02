// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { WorkApproval } from '@wbfm/shared';
import { API } from '@/lib/api/endpoints';
import { createTestQueryClient } from '@/test/render';
import { PENDING_APPROVALS_REFETCH_MS, usePendingApprovals } from './use-pending-approvals';

const apiGetMock = vi.hoisted(() => vi.fn());
const stream = vi.hoisted(() => {
  type StreamState = { snapshot: unknown; connected: boolean };
  let state: StreamState = { snapshot: null, connected: false };
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    get: () => state,
    set: (next: StreamState) => {
      state = next;
      emit();
    },
    reset: () => {
      state = { snapshot: null, connected: false };
      emit();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
});

vi.mock('./use-work-signals', async () => {
  const React = await import('react');
  return {
    useWorkSignals: () =>
      React.useSyncExternalStore(stream.subscribe, stream.get, stream.get),
  };
});

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet: apiGetMock };
});

function approval(id: string): WorkApproval {
  return {
    id,
    source: 'tool',
    title: `待审批 ${id}`,
    tool: 'read_file',
    permission: 'read',
    argsSummary: null,
    runId: null,
    conversationId: null,
    createdAt: '2027-01-02T00:00:00.000Z',
    expiresAt: null,
    deepLink: '/approvals',
  };
}

function createWrapper() {
  const queryClient = createTestQueryClient();
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('usePendingApprovals（待审批提醒）', () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    stream.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('从 /api/approvals 读取待审批列表并返回数量（与审批中心同缓存键）', async () => {
    apiGetMock.mockResolvedValue({ approvals: [approval('a'), approval('b')] });
    const { result } = renderHook(() => usePendingApprovals(), { wrapper: createWrapper() });
    expect(result.current.count).toBe(0);
    await waitFor(() => expect(result.current.count).toBe(2));
    expect(result.current.approvals.map((item) => item.id)).toEqual(['a', 'b']);
    expect(apiGetMock).toHaveBeenCalledWith(API.approvals);
    expect(PENDING_APPROVALS_REFETCH_MS).toBe(15_000);
  });

  it('接口失败时安全降级为空列表（count=0），不抛出', async () => {
    apiGetMock.mockRejectedValue(new Error('network down'));
    const { result } = renderHook(() => usePendingApprovals(), { wrapper: createWrapper() });
    await waitFor(() => expect(apiGetMock).toHaveBeenCalledWith(API.approvals));
    expect(result.current.count).toBe(0);
    expect(result.current.approvals).toEqual([]);
  });

  it('工作信号 SSE 快照到达后即时同步计数并覆盖旧查询结果（不等待 15s 轮询）', async () => {
    apiGetMock.mockResolvedValue({ approvals: [approval('a'), approval('b')] });
    const { result } = renderHook(() => usePendingApprovals(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.count).toBe(2));

    act(() =>
      stream.set({
        connected: true,
        snapshot: {
          seq: 3,
          generatedAt: '2027-01-02T00:00:03.000Z',
          signals: [],
          approvals: [approval('a')],
        },
      }),
    );
    await waitFor(() => expect(result.current.count).toBe(1));
    expect(result.current.approvals.map((item) => item.id)).toEqual(['a']);

    act(() =>
      stream.set({
        connected: true,
        snapshot: {
          seq: 4,
          generatedAt: '2027-01-02T00:00:04.000Z',
          signals: [],
          approvals: [],
        },
      }),
    );
    await waitFor(() => expect(result.current.count).toBe(0));
  });
});
