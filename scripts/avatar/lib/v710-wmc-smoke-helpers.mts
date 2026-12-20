import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** v7.10 Task 6 冒烟辅助：固定版本预检、自有进程关闭、遥测/外连/资源检查。 */
export function preflightWindowsMcp(python: string): {
  ok: boolean; pythonVersion?: string; packageVersion?: string; error?: string;
} {
  if (!fs.existsSync(python)) return { ok: false, error: 'python-missing' };
  const probe = spawnSync(python, ['-c',
    'import sys, importlib.metadata as m; print(f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"); print(m.version("windows-mcp"))',
  ], { encoding: 'utf8', timeout: 30_000 });
  if (probe.status !== 0) return { ok: false, error: 'preflight-failed' };
  const [pythonVersion, packageVersion] = probe.stdout.trim().split(/\r?\n/);
  return { ok: true, pythonVersion, packageVersion };
}

export function closeOwnPid(pid: number): boolean {
  try {
    const script = [
      `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue`,
      'if ($p) { try { $null = $p.CloseMainWindow() } catch {}; Start-Sleep -Milliseconds 700 }',
      `$left = Get-Process -Id ${pid} -ErrorAction SilentlyContinue`,
      `if ($left) { Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 300 }`,
      `if (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { Write-Output 'alive' } else { Write-Output 'gone' }`,
    ].join('; ');
    const out = execFileSync('powershell', ['-NoProfile', '-Command', script], {
      timeout: 15_000, encoding: 'utf8',
    }).trim();
    return out === 'gone';
  } catch {
    return false;
  }
}

export function inspectWindowsMcpRuntime(python: string): {
  serverFound: boolean;
  workingSetMb: number | null;
  nonLoopbackConnections: number | null;
  telemetryGuardPresent: boolean;
} {
  const script = [
    "$p = Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'python' -and $_.CommandLine -match 'windows_mcp' -and $_.CommandLine -match 'serve' } | Select-Object -First 1",
    "if (-not $p) { Write-Output 'none'; exit 0 }",
    '$proc = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue',
    "$conns = @(Get-NetTCPConnection -OwningProcess $p.ProcessId -ErrorAction SilentlyContinue | Where-Object { $_.RemoteAddress -notin @('127.0.0.1','::1','0.0.0.0','::','') })",
    "$ws = if ($proc) { [math]::Round($proc.WorkingSet64 / 1MB, 1) } else { 0 }",
    'Write-Output ("found|{0}|{1}" -f $ws, $conns.Count)',
  ].join('; ');
  const probe = spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 15_000 });
  const line = (probe.stdout ?? '').trim();
  const match = /^found\|([\d.]+)\|(\d+)$/.exec(line);
  const venvRoot = path.resolve(path.dirname(python), '..');
  const mainPy = path.join(venvRoot, 'Lib', 'site-packages', 'windows_mcp', '__main__.py');
  let telemetryGuardPresent = false;
  try {
    const source = fs.readFileSync(mainPy, 'utf8');
    telemetryGuardPresent = source.includes('ANONYMIZED_TELEMETRY') && source.includes('!= "false"');
  } catch {
    telemetryGuardPresent = false;
  }
  return {
    serverFound: !!match,
    workingSetMb: match ? Number(match[1]) : null,
    nonLoopbackConnections: match ? Number(match[2]) : null,
    telemetryGuardPresent,
  };
}
