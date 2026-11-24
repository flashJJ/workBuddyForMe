/**
 * 宿主进程句柄（v5.2 M3）：把普通 spawn 与沙箱 CreateProcess 统一成
 * 「写一行 / 收 stdout/stderr / 退出 / 杀进程树」四个动作，供管理器复用。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import type { SandboxEffectiveMode } from '@wbfm/shared/schemas';
import { startSandboxedProcess, type SandboxedProcessHandle } from '../sandbox-process';
import type { AppContainerProfile } from '../appcontainer';

export interface HostProcessCallbacks {
  onStdout(chunk: string): void;
  onStderr(chunk: string): void;
  onExit(code: number | null): void;
}

export interface HostProcess {
  pid: number;
  writeLine(line: string): void;
  endInput(): void;
  kill(): void;
}

export interface HostLaunchOptions {
  nodePath: string;
  hostPath: string;
  cwd: string;
  mode: SandboxEffectiveMode;
  profile?: AppContainerProfile;
  capabilitySids?: string[];
}

export function quoteWindowsArg(value: string): string {
  if (!/[\s"]/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}

export function killTree(pid: number | null): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    }).on('error', () => undefined);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // 进程已退出
    }
  }
}

function sandboxCommandLine(options: HostLaunchOptions): string {
  return [
    quoteWindowsArg(options.nodePath),
    '--preserve-symlinks-main',
    quoteWindowsArg(options.hostPath),
    '--host',
    `--mode=${options.mode}`,
  ].join(' ');
}

function wrapSpawned(child: ChildProcess, callbacks: HostProcessCallbacks): HostProcess {
  child.stdout?.on('data', (chunk: Buffer) => callbacks.onStdout(chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => callbacks.onStderr(chunk.toString('utf8')));
  child.on('error', () => callbacks.onExit(null));
  child.on('close', (code) => callbacks.onExit(code));
  return {
    pid: child.pid ?? 0,
    writeLine(line) {
      try {
        child.stdin?.write(line);
      } catch {
        // 管道已关闭：由 onExit 收敛
      }
    },
    endInput() {
      try {
        child.stdin?.end();
      } catch {
        // 已关闭
      }
    },
    kill() {
      killTree(child.pid ?? null);
    },
  };
}

function wrapSandboxed(handle: SandboxedProcessHandle): HostProcess {
  return {
    pid: handle.pid,
    writeLine: (line) => handle.write(line),
    endInput: () => handle.endInput(),
    kill() {
      // 先杀整棵进程树（宿主的 taskkill 复用同一逻辑），再兜底 TerminateProcess
      killTree(handle.pid);
      handle.terminate();
    },
  };
}

export type HostStartResult = { ok: true; process: HostProcess } | { ok: false; error: string };

export function startHostProcess(
  options: HostLaunchOptions,
  callbacks: HostProcessCallbacks,
): HostStartResult {
  if (options.mode === 'app_layer') {
    const child = spawn(
      options.nodePath,
      ['--preserve-symlinks-main', options.hostPath, '--host', `--mode=${options.mode}`],
      {
        cwd: options.cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', WBFM_SANDBOX_MODE: options.mode },
      },
    );
    return { ok: true, process: wrapSpawned(child, callbacks) };
  }
  const started = startSandboxedProcess(
    {
      commandLine: sandboxCommandLine(options),
      cwd: options.cwd,
      ...(options.profile ? { profile: options.profile } : {}),
      ...(options.capabilitySids ? { capabilitySids: options.capabilitySids } : {}),
      ...(options.mode === 'low_integrity' ? { lowIntegrity: true } : {}),
    },
    {
      onStdout: (chunk) => callbacks.onStdout(chunk.toString('utf8')),
      onStderr: (chunk) => callbacks.onStderr(chunk.toString('utf8')),
      onExit: callbacks.onExit,
    },
  );
  if (!started.ok) return started;
  return { ok: true, process: wrapSandboxed(started.process) };
}
