import { execFile } from 'node:child_process';
import path from 'node:path';

/**
 * v7.10 Task 7：打包真机 E2E 的本地真实窗口夹具。
 * 仅操作测试自己打开的临时记事本窗口：打开并定位、前台激活、最小化、移动、发送 WM_CLOSE。
 * 不结束进程（避免误伤用户其他记事本窗口），不触碰真实私人文件。
 */

export async function runPowerShell(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('powershell', ['-NoProfile', '-Command', script], { windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout).trim());
    });
  });
}

/** 打开临时记事本窗口；moveTo 可选物理像素定位（副屏负坐标测试用），返回真实窗口进程与句柄 */
export async function prepareNotepadWindow(
  filePath: string,
  moveTo?: { x: number; y: number; width?: number; height?: number },
): Promise<{ pid: number; handle: string }> {
  const fileName = path.basename(filePath);
  const shouldMove = Boolean(moveTo);
  const script = [
    `Start-Process notepad.exe -ArgumentList '"${filePath}"' | Out-Null`,
    '$p = $null',
    `for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Milliseconds 150; $p = Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*${fileName}*' -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($p) { break } }`,
    'Add-Type @"',
    'using System; using System.Runtime.InteropServices;',
    'public static class WbfmWin {',
    '  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();',
    '  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hgt, bool repaint);',
    '}',
    '"@',
    '$h = if ($p) { $p.MainWindowHandle } else { [IntPtr]::Zero }',
    shouldMove && moveTo
      ? `if ($h -ne [IntPtr]::Zero) { [WbfmWin]::SetProcessDPIAware() | Out-Null; [WbfmWin]::MoveWindow($h, ${moveTo.x}, ${moveTo.y}, ${moveTo.width ?? 800}, ${moveTo.height ?? 600}, $true) | Out-Null }`
      : '',
    'Start-Sleep -Milliseconds 300',
    'Write-Output "$(if ($p) { $p.Id } else { 0 })|$($h.ToInt64())"',
  ].filter(Boolean).join('\n');
  const out = await runPowerShell(script);
  const [pidText, handle] = out.split('|');
  return { pid: Number(pidText), handle: handle ?? '' };
}

/** 把指定窗口带到前台（ALT 解锁前台锁 + SetForegroundWindow/SwitchToThisWindow） */
export async function activateWindow(handle: string): Promise<void> {
  const script = [
    'Add-Type @"',
    'using System; using System.Runtime.InteropServices;',
    'public static class WbfmFocus {',
    '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);',
    '  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);',
    '  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool alt);',
    '  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);',
    '  public static void Force(IntPtr h) {',
    '    ShowWindow(h, 9);',
    '    keybd_event(0x12, 0, 0, UIntPtr.Zero);',
    '    BringWindowToTop(h); SetForegroundWindow(h); SwitchToThisWindow(h, true);',
    '    keybd_event(0x12, 0, 2, UIntPtr.Zero);',
    '  }',
    '}',
    '"@',
    `[WbfmFocus]::Force([IntPtr][long]${handle})`,
  ].join('\n');
  await runPowerShell(script);
}

/** 最小化指定窗口（SW_MINIMIZE，不激活其他窗口） */
export async function minimizeWindow(handle: string): Promise<void> {
  const script = [
    'Add-Type @"',
    'using System; using System.Runtime.InteropServices;',
    'public static class WbfmMin {',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);',
    '}',
    '"@',
    `[WbfmMin]::ShowWindow([IntPtr][long]${handle}, 6) | Out-Null`,
  ].join('\n');
  await runPowerShell(script);
}

/** 移动指定窗口到新的物理坐标（窗口矩形变化失效测试用） */
export async function moveWindow(
  handle: string,
  x: number,
  y: number,
  width = 800,
  height = 600,
): Promise<void> {
  const script = [
    'Add-Type @"',
    'using System; using System.Runtime.InteropServices;',
    'public static class WbfmMove {',
    '  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();',
    '  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hgt, bool repaint);',
    '}',
    '"@',
    '[WbfmMove]::SetProcessDPIAware() | Out-Null',
    `[WbfmMove]::MoveWindow([IntPtr][long]${handle}, ${x}, ${y}, ${width}, ${height}, $true) | Out-Null`,
  ].join('\n');
  await runPowerShell(script);
}

/** 向指定窗口发送 WM_CLOSE（只关闭本测试窗口，不结束进程） */
export async function closeWindow(handle: string): Promise<void> {
  const script = [
    'Add-Type @"',
    'using System; using System.Runtime.InteropServices;',
    'public static class WbfmClose {',
    '  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr wParam, IntPtr lParam);',
    '}',
    '"@',
    `[WbfmClose]::PostMessage([IntPtr][long]${handle}, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null`,
  ].join('\n');
  await runPowerShell(script);
}
