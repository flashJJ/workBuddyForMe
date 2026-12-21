// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { usePetRoamingHold } from './use-pet-roaming-hold';

function setBridge(holdRoaming: ((ms: number) => void) | null) {
  (window as unknown as { wbfm?: { pet?: { holdRoaming?: (ms: number) => void } } }).wbfm =
    holdRoaming ? { pet: { holdRoaming } } : undefined;
}

describe('v7.13 usePetRoamingHold', () => {
  afterEach(() => { setBridge(null); });

  it('点击立即暂缓 15s；征询卡打开期间 hold 20s，关闭后 1.2s 缓冲恢复', () => {
    const holdRoaming = vi.fn();
    setBridge(holdRoaming);
    const { result, rerender } = renderHook(({ open }) => usePetRoamingHold(open), {
      initialProps: { open: false },
    });
    act(() => { result.current(); });
    expect(holdRoaming).toHaveBeenLastCalledWith(15_000);
    rerender({ open: true });
    expect(holdRoaming).toHaveBeenLastCalledWith(20_000);
    rerender({ open: false });
    expect(holdRoaming).toHaveBeenLastCalledWith(1_200);
  });

  it('桥缺失时不抛错（浏览器预览/旧主进程）', () => {
    setBridge(null);
    const { result } = renderHook(() => usePetRoamingHold(true));
    expect(() => result.current()).not.toThrow();
  });
});
