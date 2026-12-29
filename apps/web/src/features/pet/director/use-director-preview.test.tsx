// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiPost } from '@/lib/api/client';
import { useDirectorPreview } from './use-director-preview';

vi.mock('@/lib/api/client', () => ({ apiPost: vi.fn(async () => ({ ok: true })) }));

afterEach(() => {
  vi.clearAllMocks();
  delete window.wbfm;
});

describe('useDirectorPreview.stop', () => {
  it('桌面端优先走宠物 IPC 取消，不依赖 Pet MCP HTTP', async () => {
    const cancelDirective = vi.fn(async () => true);
    window.wbfm = { pet: { cancelDirective } as never };
    const { result } = renderHook(() => useDirectorPreview());
    await act(async () => { await result.current.stop(); });
    expect(cancelDirective).toHaveBeenCalledTimes(1);
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('纯浏览器仍回退 /api/pet/stop', async () => {
    const { result } = renderHook(() => useDirectorPreview());
    await act(async () => { await result.current.stop(); });
    expect(apiPost).toHaveBeenCalledWith('/api/pet/stop');
  });

  it('v7.70：桌面 IPC 返回 false（私聊窗非主窗被拒）时回落 /api/pet/stop', async () => {
    const cancelDirective = vi.fn(async () => false);
    window.wbfm = { pet: { cancelDirective } as never };
    const { result } = renderHook(() => useDirectorPreview());
    await act(async () => { await result.current.stop(); });
    expect(cancelDirective).toHaveBeenCalledTimes(1);
    expect(apiPost).toHaveBeenCalledWith('/api/pet/stop');
  });
});
