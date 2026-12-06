// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/api/client';
import { useMeetingCommands } from './use-meeting-commands';

const api = vi.hoisted(() => ({ post: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiPost: api.post, apiSend: api.send };
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('useMeetingCommands', () => {
  it('busy 时排队，idle 后按 FIFO 发送并保留 requestId', async () => {
    api.post.mockResolvedValue({ triggered: false, speakerIds: [] });
    const { result, rerender } = renderHook(
      ({ busy }) => useMeetingCommands({ meetingId: 'm1', active: true, serverBusy: busy }),
      { initialProps: { busy: true } },
    );
    act(() => result.current.submit('第一条'));
    act(() => result.current.submit('第二条'));
    expect(result.current.queued).toHaveLength(2);
    expect(api.post).not.toHaveBeenCalled();

    rerender({ busy: false });
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post.mock.calls[0]![1].content).toBe('第一条');
    expect(api.post.mock.calls[0]![1].clientRequestId).toBeTruthy();
  });

  it('triggered 后等待 idleRevision 增长才发送下一条', async () => {
    let resolveFirst!: (value: { triggered: boolean }) => void;
    api.post.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    const { result, rerender } = renderHook(
      ({ idleRevision, busy }) => useMeetingCommands({
        meetingId: 'm1', active: true, serverBusy: busy, idleRevision,
      }),
      { initialProps: { idleRevision: 3, busy: false } },
    );
    act(() => result.current.submit('@A 第一条'));
    act(() => result.current.submit('@A 第二条'));
    await waitFor(() => expect(result.current.sending?.content).toBe('@A 第一条'));
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(result.current.queued).toHaveLength(1);
    await act(async () => {
      resolveFirst({ triggered: true });
      await Promise.resolve();
    });
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(result.current.queued).toHaveLength(1);

    rerender({ idleRevision: 3, busy: true });
    rerender({ idleRevision: 4, busy: false });
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
  });

  it('409 回队等待，不作为普通错误提示', async () => {
    api.post.mockRejectedValueOnce(new ApiClientError('CONFLICT', 'busy', 409));
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useMeetingCommands({ meetingId: 'm1', active: true, serverBusy: false, onError }),
    );
    act(() => result.current.submit('追问'));
    await waitFor(() => expect(result.current.queued).toHaveLength(1));
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.sending).toBeNull();
  });

  it('网络错误后退避并最终停止自动重试，不形成紧密请求循环', async () => {
    vi.useFakeTimers();
    api.post.mockRejectedValue(new Error('network down'));
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useMeetingCommands({ meetingId: 'm1', active: true, serverBusy: false, onError }),
    );
    await act(async () => result.current.submit('重试消息'));
    await act(async () => { await Promise.resolve(); });
    expect(api.post).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(api.post.mock.calls.length).toBeLessThanOrEqual(2);
    vi.useRealTimers();
  });

  it('finish 清空待发送队列，终态 hook 不再提交', async () => {
    api.post.mockResolvedValue({});
    const { result, rerender } = renderHook(
      ({ active }) => useMeetingCommands({ meetingId: 'm1', active, serverBusy: true }),
      { initialProps: { active: true } },
    );
    act(() => result.current.submit('不发送'));
    await act(async () => { await result.current.finish(); });
    expect(result.current.queued).toHaveLength(0);
    rerender({ active: false });
    act(() => result.current.submit('终态'));
    expect(api.post).toHaveBeenCalledTimes(1); // 仅 finish，不发送排队内容
  });
});
