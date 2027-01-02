// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { WorkApproval } from '@wbfm/shared';
import { API } from '@/lib/api/endpoints';
import { createTestQueryClient } from '@/test/render';
import { PENDING_APPROVALS_REFETCH_MS, usePendingApprovals } from './use-pending-approvals';

const apiGetMock = vi.hoisted(() => vi.fn());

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
});
