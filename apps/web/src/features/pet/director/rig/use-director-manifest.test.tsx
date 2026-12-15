// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PetCapabilityManifest } from '@wbfm/shared/schemas';
import { useDirectorManifest } from './use-director-manifest';

const apiGet = vi.fn();
const getRig = vi.fn();
const isOpen = vi.fn();
vi.mock('@/lib/api/client', () => ({ apiGet: (path: string) => apiGet(path) }));
vi.mock('../../pet-bridge', () => ({ getPetBridge: () => ({ getRig, isOpen }) }));

const manifest = { digest: 'abcd1234' } as PetCapabilityManifest;

beforeEach(() => {
  apiGet.mockReset().mockResolvedValue(manifest);
  getRig.mockReset().mockResolvedValue('vrm1');
  isOpen.mockReset().mockResolvedValue(true);
});

afterEach(() => vi.useRealTimers());

describe('useDirectorManifest', () => {
  it('每次打开都读取当前 rig；关闭重开重新请求而不是跨模型缓存', async () => {
    const { result, rerender } = renderHook(({ open }) => useDirectorManifest(open), {
      initialProps: { open: false },
    });
    expect(apiGet).not.toHaveBeenCalled();
    rerender({ open: true });
    await waitFor(() => expect(result.current.manifest).toBe(manifest));
    expect(apiGet).toHaveBeenCalledWith('/api/pet/capabilities?rig=vrm1');
    getRig.mockResolvedValueOnce('vrm0');
    rerender({ open: false });
    rerender({ open: true });
    await waitFor(() => expect(apiGet).toHaveBeenLastCalledWith('/api/pet/capabilities?rig=vrm0'));
  });

  it('旧桥查询失败时不猜 rig，回落不带参数的静态清单', async () => {
    getRig.mockRejectedValueOnce(new Error('old main'));
    const { result } = renderHook(() => useDirectorManifest(true));
    await waitFor(() => expect(result.current.manifest).toBe(manifest));
    expect(apiGet).toHaveBeenCalledWith('/api/pet/capabilities');
  });

  it('首次 rig 未就绪时保留 unknown 清单，ready 后自动刷新', async () => {
    vi.useFakeTimers();
    getRig.mockResolvedValueOnce(null).mockResolvedValue('vrm1');
    renderHook(() => useDirectorManifest(true));
    await act(async () => { await Promise.resolve(); });
    expect(apiGet).toHaveBeenCalledWith('/api/pet/capabilities?rig=unknown');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_100);
    });
    expect(apiGet).toHaveBeenLastCalledWith('/api/pet/capabilities?rig=vrm1');
  });
});
