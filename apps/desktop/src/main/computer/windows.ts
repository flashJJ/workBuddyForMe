import { spawn } from 'node:child_process';
import type {
  AppLaunchArgs,
  WindowFocusArgs,
  WindowInfo,
  WindowListResponse,
} from '@wbfm/shared/schemas';
import { createPowerShellRunner, PS_PRELUDE, type PowerShellRunner } from './ps';

/**
 * 窗口管理桥：EnumWindows 枚举可见顶层窗口（标题/句柄/矩形/进程名/前台标记），
 * SetForegroundWindow + ShowWindow(SW_RESTORE) 激活目标窗口。
 * 坐标经 PS_PRELUDE 的 SetProcessDPIAware 统一为物理像素。
 */
const WINDOW_LIST_SCRIPT = `
${PS_PRELUDE}
$ErrorActionPreference = 'Stop'
$sig = @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WbfmWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
'@
Add-Type -TypeDefinition $sig -ReferencedAssemblies @()
$fg = [WbfmWin]::GetForegroundWindow()
$rows = New-Object System.Collections.Generic.List[object]
$cb = [WbfmWin+EnumProc]{
  param([IntPtr]$h, [IntPtr]$l)
  if (-not [WbfmWin]::IsWindowVisible($h)) { return $true }
  $sb = New-Object System.Text.StringBuilder 512
  [void][WbfmWin]::GetWindowTextW($h, $sb, 512)
  $t = $sb.ToString()
  if ($t.Length -eq 0) { return $true }
  $r = New-Object WbfmWin+RECT
  if (-not [WbfmWin]::GetWindowRect($h, [ref]$r)) { return $true }
  $w = $r.Right - $r.Left; $hh = $r.Bottom - $r.Top
  if ($w -le 0 -or $hh -le 0) { return $true }
  $procId = [uint32]0
  [void][WbfmWin]::GetWindowThreadProcessId($h, [ref]$procId)
  $pname = ''
  try { $pname = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch { }
  $rows.Add([pscustomobject]@{
    handle = $h.ToInt64().ToString()
    title = $t
    processName = $pname
    processId = [int]$procId
    rect = @{ x = $r.Left; y = $r.Top; width = $w; height = $hh }
    isForeground = ($h -eq $fg)
    isMinimized = [WbfmWin]::IsIconic($h)
  })
  return $true
}
[void][WbfmWin]::EnumWindows($cb, [IntPtr]::Zero)
# PS5.1 怪癖：List[object] 经 @() 包装后 ConvertTo-Json 会炸（Argument types do not match），
# 直接管道输出则正常；单元素退化为对象由 TS 侧规整。
$rows | ConvertTo-Json -Compress -Depth 4
`.trim();

const WINDOW_FOCUS_SCRIPT = `
${PS_PRELUDE}
$ErrorActionPreference = 'Stop'
$sig = @'
using System;
using System.Runtime.InteropServices;
public class WbfmFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint attach, uint attachTo, bool on);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool altTab);
}
'@
Add-Type -TypeDefinition $sig
$h = [IntPtr][int64]$args[0]
if ([WbfmFocus]::IsIconic($h)) { [void][WbfmFocus]::ShowWindow($h, 9) }
$ok = [WbfmFocus]::GetForegroundWindow() -eq $h
if (-not $ok) {
  # 前台锁只信任"最近有用户输入"的进程：先注入一次 Alt 键，再抢焦点（Windows 常见解锁法）
  [WbfmFocus]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 80
  [void][WbfmFocus]::SetForegroundWindow($h)
  [WbfmFocus]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  # SetForegroundWindow 返回 true 不等于已完成切换：等真正成为前台再返回
  for ($i = 0; $i -lt 15 -and [WbfmFocus]::GetForegroundWindow() -ne $h; $i++) {
    Start-Sleep -Milliseconds 200
  }
  $ok = [WbfmFocus]::GetForegroundWindow() -eq $h
}
if (-not $ok) {
  # 仍失败时与前台线程共享输入状态再重试
  $fgThread = [WbfmFocus]::GetWindowThreadProcessId([WbfmFocus]::GetForegroundWindow(), [IntPtr]::Zero)
  $curThread = [WbfmFocus]::GetCurrentThreadId()
  $attached = $false
  if ($fgThread -ne 0 -and $fgThread -ne $curThread) {
    $attached = [WbfmFocus]::AttachThreadInput($curThread, $fgThread, $true)
  }
  try {
    [void][WbfmFocus]::SetForegroundWindow($h)
    for ($i = 0; $i -lt 10 -and [WbfmFocus]::GetForegroundWindow() -ne $h; $i++) {
      Start-Sleep -Milliseconds 200
    }
    if ([WbfmFocus]::GetForegroundWindow() -ne $h) {
      [WbfmFocus]::SwitchToThisWindow($h, $true)
      Start-Sleep -Milliseconds 300
    }
    $ok = [WbfmFocus]::GetForegroundWindow() -eq $h
  } finally {
    if ($attached) { [void][WbfmFocus]::AttachThreadInput($curThread, $fgThread, $false) }
  }
}
if (-not $ok) { throw 'SetForegroundWindow 失败' }
'{"ok":true}'
`.trim();

interface WindowBridgeOptions {
  runner?: PowerShellRunner;
  spawnImpl?: typeof spawn;
}

export async function listWindows(options: WindowBridgeOptions = {}): Promise<WindowListResponse> {
  const runner = options.runner ?? createPowerShellRunner();
  const stdout = await runner(WINDOW_LIST_SCRIPT);
  const trimmed = stdout.trim();
  if (!trimmed) return { windows: [] };
  const parsed = JSON.parse(trimmed) as WindowInfo[] | WindowInfo;
  return { windows: Array.isArray(parsed) ? parsed : [parsed] };
}

/**
 * v7.70 真机：窗口列表默认走沙箱 PowerShell；宿主偶发失败（AppContainer/超时）会让只读窗口查询 500。
 * 失败时回落直连只读 PowerShell（与 probeForeground 的进程名兜底同思路），不让只读接口整体不可用。
 */
export async function listWindowsResilient(
  sandboxRunner: PowerShellRunner,
  directRunner: PowerShellRunner,
): Promise<WindowListResponse> {
  try {
    return await listWindows({ runner: sandboxRunner });
  } catch {
    return listWindows({ runner: directRunner });
  }
}

/**
 * v7.69 真机修复：AppContainer 内 PowerShell 看不到外层进程（Get-Process 失败 → processName 为空），
 * 导致敏感应用黑名单与前台应用兜底标签失效；空进程名时用直连只读查询补齐，不改变沙箱枚举主路径。
 */
export async function resolveProcessNameWithFallback(
  processName: string,
  processId: number | undefined,
  directRunner: PowerShellRunner,
): Promise<string> {
  const listed = processName.trim();
  if (listed) return listed;
  if (typeof processId !== 'number' || !Number.isInteger(processId) || processId <= 0) return '';
  try {
    const stdout = await directRunner(
      'try { (Get-Process -Id ([int]$args[0]) -ErrorAction Stop).ProcessName } catch { "" }',
      [String(processId)],
    );
    return stdout.trim();
  } catch {
    return '';
  }
}

/**
 * v7.70 真机修复：窗口枚举经沙箱 PowerShell 时，AppContainer 内 Get-Process 看不到外层进程 →
 * 窗口列表 processName 为空；按进程名校验的写后复核（app_launch 的 PROCESS_MISSING）与黑名单会失效。
 * 对空进程名的窗口用直连只读 PowerShell 批量回填（一次调用，非逐窗），失败保持原样。
 */
export async function fillMissingWindowProcessNames(
  windows: WindowInfo[],
  directRunner: PowerShellRunner,
): Promise<WindowInfo[]> {
  const missing = [
    ...new Set(
      windows
        .filter((item) => !item.processName.trim() && typeof item.processId === 'number' && item.processId > 0)
        .map((item) => item.processId as number),
    ),
  ];
  if (missing.length === 0) return windows;
  const script =
    'foreach ($raw in $args) { $id = [int]$raw; try { $p = Get-Process -Id $id -ErrorAction Stop; "$id`t$($p.ProcessName)" } catch {} }';
  let stdout: string;
  try {
    stdout = await directRunner(script, missing.map(String));
  } catch {
    return windows;
  }
  const names = new Map<string, string>();
  for (const line of stdout.split(/\r?\n/)) {
    const [id, name] = line.split('\t');
    if (id && name) names.set(id.trim(), name.trim());
  }
  if (names.size === 0) return windows;
  return windows.map((item) =>
    item.processName.trim() || !item.processId
      ? item
      : { ...item, processName: names.get(String(item.processId)) ?? '' },
  );
}

/** 激活窗口：按 handle 或标题子串（标题匹配先经 listWindows 解析成 handle） */
export async function focusWindow(
  args: WindowFocusArgs,
  options: WindowBridgeOptions = {},
): Promise<void> {
  const runner = options.runner ?? createPowerShellRunner();
  let handle = args.handle;
  if (!handle) {
    const { windows } = await listWindows(options);
    const needle = args.title!.toLowerCase();
    const hit = windows.find((w) => w.title.toLowerCase().includes(needle));
    if (!hit) throw new Error(`未找到标题包含 "${args.title}" 的窗口`);
    handle = hit.handle;
  }
  await runner(WINDOW_FOCUS_SCRIPT, [handle]);
}

/** 启动应用：CreateProcess 语义（shell:false，参数逐个传递，不经过 cmd 拼接） */
export async function launchApp(
  args: AppLaunchArgs,
  options: WindowBridgeOptions = {},
): Promise<void> {
  const spawnFn = options.spawnImpl ?? spawn;
  await new Promise<void>((resolve, reject) => {
    const child = spawnFn(args.target, args.args, { detached: true, stdio: 'ignore', shell: false });
    child.once('error', (e) => reject(new Error(`启动失败：${e.message}`)));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}
