// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useMeetingMemory } from './use-meeting-memory';

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock('@/lib/api/client', () => ({
  apiGet: api.get,
  apiPatch: api.patch,
  apiPost: vi.fn(),
  apiSend: vi.fn(),
}));

describe('useMeetingMemory 会议切换与设置请求', () => {
  it('旧会议迟到响应不能回填新会议', async () => {
    let resolveOld!: (value: unknown) => void;
    api.get.mockImplementation((path: string) => {
      if (path.includes('/m1/')) {
        return new Promise((resolve) => {
          if (path.includes('memory-settings')) resolveOld = resolve;
        });
      }
      return Promise.resolve(path.includes('memory-settings')
        ? { readEnabled: false, captureEnabled: false, storyRecallEnabled: true }
        : { batch: null, candidates: [], counts: {} });
    });
    const { result, rerender } = renderHook(({ id }) => useMeetingMemory(id), {
      initialProps: { id: 'm1' },
    });
    rerender({ id: 'm2' });
    await waitFor(() => expect(result.current.settings?.storyRecallEnabled).toBe(true));
    resolveOld({ readEnabled: true, captureEnabled: true, storyRecallEnabled: false });
    await Promise.resolve();
    expect(result.current.settings?.storyRecallEnabled).toBe(true);
  });

  it('旧 PATCH 晚返回不能覆盖较新的设置', async () => {
    const pending: Array<{ resolve: (value: unknown) => void }> = [];
    api.patch.mockImplementation(() => new Promise((resolve) => { pending.push({ resolve }); }));
    api.get.mockResolvedValue({ readEnabled: true, captureEnabled: true, storyRecallEnabled: false });
    const { result } = renderHook(() => useMeetingMemory('m1'));
    await waitFor(() => expect(result.current.settings).not.toBeNull());

    const oldUpdate = result.current.updateSettings({ storyRecallEnabled: true });
    const newUpdate = result.current.updateSettings({ readEnabled: false });
    await waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => {
      pending[1]!.resolve({ readEnabled: true, captureEnabled: true, storyRecallEnabled: true });
      await newUpdate;
    });
    await act(async () => {
      pending[0]!.resolve({ readEnabled: true, captureEnabled: true, storyRecallEnabled: false });
      await oldUpdate;
    });
    expect(result.current.settings).toMatchObject({ readEnabled: true, storyRecallEnabled: true });
  });

  it('设置保存失败保留服务端旧值，并由面板 reload 回滚', async () => {
    api.get.mockResolvedValue({ readEnabled: true, captureEnabled: true, storyRecallEnabled: false });
    api.patch.mockRejectedValueOnce(new Error('conflict'));
    const { result } = renderHook(() => useMeetingMemory('m1'));
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await expect(result.current.updateSettings({ storyRecallEnabled: true })).rejects.toThrow('conflict');
    expect(result.current.settings?.storyRecallEnabled).toBe(false);
  });
});
