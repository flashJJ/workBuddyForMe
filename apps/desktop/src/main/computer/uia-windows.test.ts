import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { WindowInfo } from '@wbfm/shared/schemas';
import { UiaBridgeError, listUiaElements } from './uia';
import {
  fillMissingWindowProcessNames,
  focusWindow,
  launchApp,
  listWindows,
  listWindowsResilient,
  resolveProcessNameWithFallback,
} from './windows';

const UIA_FIXTURE = JSON.stringify({
  windowTitle: '记事本',
  elements: [
    { name: '文本编辑器', controlType: 'Edit', automationId: '15', rect: { x: 10, y: 40, width: 780, height: 500 }, interactable: true },
  ],
  totalNodes: 12,
});

describe('UIA 控件枚举（PowerShell 桥）', () => {
  it('解析控件清单（数组场景）', async () => {
    const res = await listUiaElements({ maxNodes: 200 }, { runner: async () => UIA_FIXTURE });
    expect(res.windowTitle).toBe('记事本');
    expect(res.elements).toHaveLength(1);
    expect(res.elements[0]!.controlType).toBe('Edit');
    expect(res.totalNodes).toBe(12);
  });

  it('ConvertTo-Json 单元素退化为对象时规整为数组', async () => {
    const single = JSON.stringify({
      windowTitle: '记事本',
      elements: { name: '保存', controlType: 'Button', automationId: '', rect: { x: 1, y: 2, width: 3, height: 4 }, interactable: true },
      totalNodes: 3,
    });
    const res = await listUiaElements({ maxNodes: 100 }, { runner: async () => single });
    expect(res.elements).toHaveLength(1);
    expect(res.elements[0]!.name).toBe('保存');
  });

  it('脚本参数传递 windowTitle 与 maxNodes', async () => {
    let got: string[] = [];
    await listUiaElements({ windowTitle: '记事', maxNodes: 50 }, {
      runner: async (_s, args) => {
        got = args ?? [];
        return UIA_FIXTURE;
      },
    });
    expect(got).toEqual(['记事', '50', '']);
  });

  it('脚本保留 PowerShell \\d 正则并按 HWND 优先，不回退标题/前台', async () => {
    let script = '';
    await listUiaElements({ windowHandle: '1234', maxNodes: 10 }, {
      runner: async (value) => { script = value; return UIA_FIXTURE; },
    });
    expect(script).toContain("$windowHandle -match '^\\d{1,15}$'");
    expect(script.indexOf('FromHandle($hwnd)')).toBeLessThan(script.indexOf('$title.Length -gt 0'));
  });

  it('脚本取 $el 的 RuntimeId、枚举根级全部兄弟，并透传 truncated 标志', async () => {
    let script = '';
    const res = await listUiaElements({ windowHandle: '1234', maxNodes: 2 }, {
      runner: async (value) => {
        script = value;
        return JSON.stringify({
          windowTitle: '记事本', windowHandle: '1234', totalNodes: 10, truncated: true,
          elements: [{ name: '保存', controlType: 'Button', automationId: '', processId: 42, runtimeId: '42.1',
            rect: { x: 1, y: 2, width: 3, height: 4 }, interactable: true }],
        });
      },
    });
    expect(script).toContain('$el.GetRuntimeId()');
    expect(script).not.toContain('$c.GetRuntimeId()');
    expect(script).toContain('$first = $walker.GetFirstChild($root)');
    expect(script).toContain('$first = $walker.GetNextSibling($first)');
    expect(script).toContain('$truncated = $true');
    expect(script).toContain('truncated = $truncated');
    expect(res.truncated).toBe(true);
    const legacy = await listUiaElements({ maxNodes: 100 }, { runner: async () => UIA_FIXTURE });
    expect(legacy.truncated).toBe(false);
  });

  it('根窗口 HWND 回退补到子元素，显式子窗口句柄保留', async () => {
    const payload = JSON.stringify({ windowTitle: '记事本', windowHandle: '1234', totalNodes: 2,
      elements: [
        { name: '保存', controlType: 'Button', automationId: '', processId: 42, runtimeId: '42.1', rect: { x: 1, y: 2, width: 3, height: 4 }, interactable: true },
        { name: '菜单', controlType: 'MenuItem', automationId: '', processId: 42, runtimeId: '42.2', windowHandle: '0', rect: { x: 1, y: 2, width: 3, height: 4 }, interactable: true },
      ] });
    const res = await listUiaElements({ windowHandle: '1234', maxNodes: 10 },
      { runner: async () => payload });
    expect(res.elements.every((element) => element.windowHandle === '1234')).toBe(true);
  });

  it('脚本包含元素级遮挡/虚拟化/自绘探测与结构化权限错误输出', async () => {
    let script = '';
    await listUiaElements({ windowHandle: '1234', maxNodes: 10 }, {
      runner: async (value) => { script = value; return UIA_FIXTURE; },
    });
    for (const token of [
      'WindowFromPoint', 'GetAncestor', 'VirtualizedItemPattern', 'occlusion = $occlusion',
      'customDrawn = $customDrawn', 'offscreenNodes = $offscreenNodes', 'virtualizedNodes = $virtualizedNodes',
      'Write-UiaError', 'permission_denied', 'window_not_available',
    ]) expect(script).toContain(token);
  });

  it('自绘判定仅把 Pane/Custom/Window/Group 视为容器，Document 属语义节点', async () => {
    let script = '';
    await listUiaElements({ windowHandle: '1234', maxNodes: 10 }, {
      runner: async (value) => { script = value; return UIA_FIXTURE; },
    });
    expect(script).toContain("$containerTypes = @('Pane', 'Custom', 'Window', 'Group')");
    expect(script).not.toContain("'Document'");
    expect(script).toContain('$semanticNodes -eq 0 -and ($customNodes -gt 0 -or $total -eq 0)');
  });

  it('离屏与零矩形节点互斥计入 offscreenNodes，避免漏计或重复', async () => {
    let script = '';
    await listUiaElements({ windowHandle: '1234', maxNodes: 10 }, {
      runner: async (value) => { script = value; return UIA_FIXTURE; },
    });
    expect(script).toContain('$zeroRect = -not ($r.Width -gt 0 -and $r.Height -gt 0)');
    expect(script).toContain('if ($offscreen -or $zeroRect) { $offscreenNodes++ }');
    expect(script).toContain('if (-not $offscreen -and -not $zeroRect) {');
    expect(script).not.toContain('if ($offscreen) { $offscreenNodes++ }');
  });

  it('异常分类优先异常类型/HResult，消息正则仅兜底且错误 payload 只输出脱敏 errorCode', async () => {
    let script = '';
    await listUiaElements({ windowHandle: '1234', maxNodes: 10 }, {
      runner: async (value) => { script = value; return UIA_FIXTURE; },
    });
    expect(script).toContain('function Get-UiaExceptionCode($err)');
    expect(script).toContain('UnauthorizedAccessException$|SecurityException$');
    expect(script).toContain('ElementNotAvailableException$');
    expect(script).toContain('0x80070005L');
    expect(script).toContain('0x80040201L');
    expect(script.indexOf('$hr -eq 0x80070005L')).toBeLessThan(script.indexOf('$msg -match $accessPattern'));
    expect(script.indexOf('$hr -eq 0x80040201L')).toBeLessThan(script.indexOf('$msg -match $windowMissingPattern'));
    expect(script).toContain('[pscustomobject]@{ ok = $false; errorCode = $code }');
    expect(script).not.toContain('errorCode = $msg');
  });

  it('错误详情不随 UiaBridgeError 泄露消息/标题/路径', async () => {
    const payload = JSON.stringify({
      ok: false, errorCode: 'permission_denied',
      message: '拒绝访问 C:\\secret\\path', windowTitle: '机密窗口', path: 'C:\\secret',
    });
    const error = await listUiaElements({ windowHandle: '1234', maxNodes: 10 }, {
      runner: async () => payload,
    }).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'uia_permission_denied', status: 403, message: 'uia_permission_denied' });
    expect(String((error as Error).message)).not.toContain('secret');
    expect(String((error as Error).message)).not.toContain('机密窗口');
  });

  it('透传自绘/离屏/虚拟化树信号与元素级遮挡字段', async () => {
    const payload = JSON.stringify({
      ok: true, windowTitle: '记事本', windowHandle: '1234', totalNodes: 4, truncated: false,
      customDrawn: true, offscreenNodes: 2, virtualizedNodes: 1,
      elements: [{ name: '保存', controlType: 'Button', automationId: '', processId: 42, runtimeId: '42.1',
        rect: { x: 1, y: 2, width: 3, height: 4 }, interactable: true,
        isOffscreen: false, virtualized: true, occlusion: 'occluded' }],
    });
    const res = await listUiaElements({ windowHandle: '1234', maxNodes: 10 },
      { runner: async () => payload });
    expect(res).toMatchObject({
      customDrawn: true, offscreenNodes: 2, virtualizedNodes: 1,
      elements: [{ virtualized: true, isOffscreen: false, occlusion: 'occluded' }],
    });
  });

  it('权限不足/窗口不可用/畸形输出映射为结构化脱敏错误码与 HTTP 状态', async () => {
    const cases = [
      [{ ok: false, errorCode: 'permission_denied' }, 'uia_permission_denied', 403],
      [{ ok: false, errorCode: 'window_not_available' }, 'uia_window_not_available', 404],
      [{ ok: false, errorCode: 'other' }, 'uia_unavailable', 503],
    ] as const;
    for (const [payload, code, status] of cases) {
      const err = await listUiaElements({ windowHandle: '1234', maxNodes: 10 }, {
        runner: async () => JSON.stringify(payload),
      }).catch((error: unknown) => error);
      expect(err).toBeInstanceOf(UiaBridgeError);
      expect(err).toMatchObject({ code, status });
    }
    await expect(listUiaElements({ maxNodes: 10 }, { runner: async () => 'not-json' }))
      .rejects.toMatchObject({ code: 'uia_unavailable', status: 503 });
  });

  it('PowerShell 失败向上抛错', async () => {
    await expect(
      listUiaElements({ maxNodes: 10 }, { runner: async () => Promise.reject(new Error('ps boom')) }),
    ).rejects.toThrow('ps boom');
  });
});

const WINDOWS_FIXTURE = JSON.stringify([
  { handle: '1234', title: '无标题 - 记事本', processName: 'notepad', rect: { x: 0, y: 0, width: 800, height: 600 }, isForeground: true },
  { handle: '5678', title: '设置', processName: 'SystemSettings', rect: { x: 10, y: 10, width: 600, height: 500 }, isForeground: false },
]);

describe('窗口管理桥', () => {
  it('listWindows 解析窗口数组', async () => {
    const res = await listWindows({ runner: async () => WINDOWS_FIXTURE });
    expect(res.windows).toHaveLength(2);
    expect(res.windows[0]!.title).toContain('记事本');
    expect(res.windows[0]!.isForeground).toBe(true);
  });

  it('空输出返回空列表', async () => {
    const res = await listWindows({ runner: async () => '' });
    expect(res.windows).toEqual([]);
  });

  it('沙箱枚举 processName 为空时用直连只读查询补齐；已有名称不重复调用', async () => {
    let calls = 0;
    const runner = async (_s: string, args?: string[]) => {
      calls += 1;
      expect(args).toEqual(['4321']);
      return 'trae\r\n';
    };
    expect(await resolveProcessNameWithFallback('', 4321, runner)).toBe('trae');
    expect(calls).toBe(1);
    expect(await resolveProcessNameWithFallback('notepad', 4321, runner)).toBe('notepad');
    expect(calls).toBe(1);
    expect(await resolveProcessNameWithFallback('', 0, runner)).toBe('');
    expect(await resolveProcessNameWithFallback('', undefined, runner)).toBe('');
  });

  it('focusWindow 按 handle 直接激活', async () => {
    let got: string[] = [];
    await focusWindow({ handle: '1234' }, {
      runner: async (_s, args) => {
        got = args ?? [];
        return '{"ok":true}';
      },
    });
    expect(got).toEqual(['1234']);
  });

  it('focusWindow 按标题子串解析 handle 后激活', async () => {
    const calls: string[][] = [];
    const runner = async (_s: string, args?: string[]) => {
      calls.push(args ?? []);
      return args?.length ? '{"ok":true}' : WINDOWS_FIXTURE;
    };
    await focusWindow({ title: '设置' }, { runner });
    expect(calls[1]).toEqual(['5678']);
  });

  it('focusWindow 标题无匹配抛错', async () => {
    await expect(
      focusWindow({ title: '不存在' }, { runner: async () => WINDOWS_FIXTURE }),
    ).rejects.toThrow('未找到');
  });

  it('launchApp spawn 成功即返回，参数逐个传递', async () => {
    let spawned: { target: string; args: string[] } | null = null;
    const spawnImpl = ((target: string, args: string[]) => {
      spawned = { target, args };
      const child = new EventEmitter() as EventEmitter & { unref(): void };
      child.unref = () => undefined;
      queueMicrotask(() => child.emit('spawn'));
      return child;
    }) as never;
    await launchApp({ target: 'notepad', args: ['a.txt'] }, { spawnImpl });
    expect(spawned).toEqual({ target: 'notepad', args: ['a.txt'] });
  });

  it('launchApp spawn 失败抛错', async () => {
    const spawnImpl = (() => {
      const child = new EventEmitter() as EventEmitter & { unref(): void };
      child.unref = () => undefined;
      queueMicrotask(() => child.emit('error', new Error('ENOENT')));
      return child;
    }) as never;
    await expect(launchApp({ target: 'nope', args: [] }, { spawnImpl })).rejects.toThrow('启动失败');
  });
});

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
