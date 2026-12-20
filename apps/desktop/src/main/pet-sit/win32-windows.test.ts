import { describe, expect, it, vi } from 'vitest';
import { listWindowEdges, type Win32WindowApi } from './win32-windows';

function fakeApi(overrides: Partial<Win32WindowApi> = {}): Win32WindowApi {
  return {
    EnumWindows: vi.fn(),
    EnumWindowsProc: {} as Win32WindowApi['EnumWindowsProc'],
    GetWindowRect: vi.fn(),
    IsWindowVisible: vi.fn(),
    IsIconic: vi.fn(),
    GetWindowLongPtrW: vi.fn(),
    GetWindowThreadProcessId: vi.fn(),
    GetLayeredWindowAttributes: vi.fn(),
    DwmGetWindowAttribute: vi.fn(),
    ...overrides,
  };
}

describe('v7.11 Task 1：win32 枚举的失败降级（TR-1.1）', () => {
  it('非 Windows/FFI 失败（api=null）返回空数组且不抛异常', () => {
    const toDip = vi.fn();
    expect(listWindowEdges({ api: null, toDip })).toEqual([]);
    expect(toDip).not.toHaveBeenCalled();
  });

  it('EnumWindows 抛错时捕获并返回已收集结果（空），不产生未捕获异常', () => {
    const api = fakeApi({
      EnumWindows: vi.fn(() => {
        throw new Error('enum failed');
      }),
    });
    expect(() => listWindowEdges({ api, ownPid: 1 })).not.toThrow();
    expect(listWindowEdges({ api, ownPid: 1 })).toEqual([]);
  });
});
