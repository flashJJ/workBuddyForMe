import { describe, expect, it } from 'vitest';
import type { WindowInfo } from '@wbfm/shared/schemas';
import { fillMissingWindowProcessNames, listWindowsResilient } from '../windows';

const WINDOWS_FIXTURE = JSON.stringify([
  { handle: '1234', title: '无标题 - 记事本', processName: 'notepad', rect: { x: 0, y: 0, width: 800, height: 600 }, isForeground: true },
  { handle: '5678', title: '设置', processName: 'SystemSettings', rect: { x: 10, y: 10, width: 600, height: 500 }, isForeground: false },
]);

describe('窗口进程名回填（沙箱 PowerShell 看不到外层进程）', () => {
  const win = (over: Partial<WindowInfo> = {}): WindowInfo => ({
    handle: '1',
    title: 't',
    processName: '',
    processId: 123,
    rect: { x: 0, y: 0, width: 10, height: 10 },
    isForeground: false,
    ...over,
  });

  it('批量回填空 processName；保留已有进程名；不带 PID 的窗口跳过', async () => {
    const calls: string[][] = [];
    const runner = async (_script: string, args?: string[]) => {
      calls.push(args ?? []);
      return '123\tNotepad\n456\tchrome\n';
    };
    const windows = [
      win({ handle: '1', processId: 123 }),
      win({ handle: '2', processName: 'existing', processId: 999 }),
      win({ handle: '3', processId: 456 }),
      win({ handle: '4', processId: undefined }),
    ];
    const result = await fillMissingWindowProcessNames(windows, runner);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(['123', '456']);
    expect(result.map((item) => item.processName)).toEqual(['Notepad', 'existing', 'chrome', '']);
    // 不改动传入数组
    expect(windows[0]!.processName).toBe('');
  });

  it('无空进程名时不调用直连 PowerShell；回填失败/空输出保持原样', async () => {
    let called = 0;
    const counting = async () => {
      called += 1;
      return '';
    };
    const unchanged = await fillMissingWindowProcessNames([win({ processName: 'Notepad' })], counting);
    expect(called).toBe(0);
    expect(unchanged[0]!.processName).toBe('Notepad');

    const failing = async (): Promise<string> => {
      throw new Error('ps failed');
    };
    const result = await fillMissingWindowProcessNames([win({ processId: 123 })], failing);
    expect(result[0]!.processName).toBe('');
  });
});

describe('窗口列表沙箱回落', () => {
  it('沙箱枚举成功时不调用直连；沙箱失败时回落直连只读 PowerShell', async () => {
    let directCalls = 0;
    const ok = await listWindowsResilient(
      async () => WINDOWS_FIXTURE,
      async () => {
        directCalls += 1;
        return WINDOWS_FIXTURE;
      },
    );
    expect(ok.windows.length).toBeGreaterThan(0);
    expect(directCalls).toBe(0);

    const fallback = await listWindowsResilient(
      async () => {
        throw new Error('sandbox host failed');
      },
      async () => {
        directCalls += 1;
        return WINDOWS_FIXTURE;
      },
    );
    expect(fallback.windows.length).toBeGreaterThan(0);
    expect(directCalls).toBe(1);
  });
});
