import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** v7.9 Task 3 / v7.10 Task 6：自有 WPF fixture 同窗口 Snapshot 中心点 vs 原生 UIA 边界中心对照。 */
export interface FixtureCenterCompareResult {
  fixtureStarted: boolean;
  fixtureForeground: boolean;
  snapshotCenter: { x: number; y: number } | null;
  uiaCenter: { x: number; y: number } | null;
  deltaPx: number | null;
  centersMatch: boolean;
  windowTitleDigestOnly: boolean;
  cleanupClosed: boolean;
  notes: string[];
}

function runPowerShell(command: string, timeout = 20_000): { ok: boolean; stdout: string } {
  const result = spawnSync('powershell', ['-NoProfile', '-STA', '-Command', command], {
    encoding: 'utf8', timeout,
  });
  return { ok: result.status === 0, stdout: (result.stdout ?? '').trim() };
}

function fixtureClose(hwnd: number, pid: number): boolean {
  const script = [
    '$sig = \'[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);\'',
    'Add-Type -MemberDefinition $sig -Name U2 -Namespace WF',
    `$h = [IntPtr]${hwnd}; [WF.U2]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null`,
    'Start-Sleep -Milliseconds 800',
    `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { $p.CloseMainWindow() | Out-Null; Start-Sleep -Milliseconds 500 }`,
    `if (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 300 }`,
    `if (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { 'alive' } else { 'gone' }`,
  ].join('; ');
  const out = runPowerShell(script, 15_000);
  return out.ok && out.stdout.includes('gone');
}

export async function runFixtureUiaCompare(
  stamp: number,
  observeSnapshot: (fixtureTitle: string) => Promise<{ center: { x: number; y: number } | null; digestOnly: boolean }>,
): Promise<FixtureCenterCompareResult> {
  const notes: string[] = [];
  const dir = path.resolve(`D:/caches/temp/wbfm-ext-fixture-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  const fixtureTitle = `WBFM Ext Fixture ${stamp}`;
  const readyFile = path.join(dir, 'ready.txt');
  const fixtureScript = path.resolve('scripts/avatar/v79-task2-uia-fixture.ps1');
  const child = spawn('powershell', [
    '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', fixtureScript,
    '-Mode', 'main', '-Title', fixtureTitle, '-X', '150', '-Y', '150', '-ReadyFile', readyFile,
  ], { stdio: 'ignore', windowsHide: false });
  let fixtureStarted = false;
  let fixtureForeground = false;
  let cleanupClosed = false;
  let hwnd = 0;
  let pid = 0;
  const waitUntil = Date.now() + 15_000;
  while (Date.now() < waitUntil) {
    if (fs.existsSync(readyFile)) {
      const lines = fs.readFileSync(readyFile, 'utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      hwnd = Number.parseInt(lines[0] ?? '0', 10);
      pid = Number.parseInt(lines[1] ?? String(child.pid ?? 0), 10);
      if (hwnd > 0) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  fixtureStarted = hwnd > 0;
  if (!fixtureStarted) {
    notes.push('fixture-not-ready');
    try { child.kill(); } catch { /* ignore */ }
    return {
      fixtureStarted, fixtureForeground: false, snapshotCenter: null, uiaCenter: null,
      deltaPx: null, centersMatch: false, windowTitleDigestOnly: true, cleanupClosed: true, notes,
    };
  }
  // 仅激活 harness 自有 fixture 窗口
  const activate = runPowerShell([
    '$sig = \'[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);\'',
    'Add-Type -MemberDefinition $sig -Name U1 -Namespace WF',
    `[WF.U1]::SetForegroundWindow([IntPtr]${hwnd}) | Out-Null`,
  ].join('; '));
  fixtureForeground = activate.ok;
  await new Promise((resolve) => setTimeout(resolve, 900));
  const uiaQuery = runPowerShell([
    'Add-Type -AssemblyName UIAutomationClient',
    'Add-Type -AssemblyName UIAutomationTypes',
    `$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, '${fixtureTitle.replace(/'/g, "''")}')`,
    '$win = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)',
    'if ($null -eq $win) { Write-Output "missing-window"; exit 0 }',
    "$idCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, 'primaryButton')",
    '$btn = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $idCond)',
    'if ($null -eq $btn) { Write-Output "missing-button"; exit 0 }',
    '$r = $btn.Current.BoundingRectangle',
    'Write-Output ("rect|{0:F1}|{1:F1}|{2:F1}|{3:F1}" -f $r.X, $r.Y, $r.Width, $r.Height)',
  ].join('; '));
  let uiaCenter: { x: number; y: number } | null = null;
  const match = /^rect\|(-?[\d.]+)\|(-?[\d.]+)\|(-?[\d.]+)\|(-?[\d.]+)/.exec(uiaQuery.stdout);
  if (match) {
    const x = Number(match[1]);
    const y = Number(match[2]);
    const w = Number(match[3]);
    const h = Number(match[4]);
    uiaCenter = { x: Math.round(x + w / 2), y: Math.round(y + h / 2) };
  } else {
    notes.push(`uia-query:${uiaQuery.stdout.slice(0, 40) || 'empty'}`);
  }
  let snapshotCenter: { x: number; y: number } | null = null;
  let digestOnly = true;
  try {
    const observed = await observeSnapshot(fixtureTitle);
    snapshotCenter = observed.center;
    digestOnly = observed.digestOnly;
  } catch (error) {
    notes.push(`snapshot-error:${error instanceof Error ? error.name : 'unknown'}`);
  }
  cleanupClosed = fixtureClose(hwnd, pid);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 忽略清理失败由 cleanupClosed/notes 说明 */ }
  const deltaPx = snapshotCenter && uiaCenter
    ? Math.max(Math.abs(snapshotCenter.x - uiaCenter.x), Math.abs(snapshotCenter.y - uiaCenter.y))
    : null;
  return {
    fixtureStarted,
    fixtureForeground,
    snapshotCenter,
    uiaCenter,
    deltaPx,
    centersMatch: deltaPx !== null && deltaPx <= 8,
    windowTitleDigestOnly: digestOnly,
    cleanupClosed,
    notes,
  };
}
