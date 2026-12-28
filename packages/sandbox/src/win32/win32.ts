/**
 * Win32 沙箱启动结果与等待辅助（v5.2）。
 * FFI 声明与加载见 win32-api.ts；这里保留给同步 PoC 启动复用的窄接口。
 */
import type { SandboxProcessInfo, Win32SandboxApi } from './win32-api';

export { getWin32 } from './win32-api';
export type { SandboxProcessInfo, StartupInfoArgs, Win32SandboxApi } from './win32-api';

export const WAIT_TIMEOUT = 258;
export const STARTF_USESTDHANDLES = 0x100;
/** 隐藏控制台窗口（GUI 主进程直执行沙箱任务必须带，否则 PowerShell/csc 会闪可见黑框） */
export const CREATE_NO_WINDOW = 0x08000000;
export const STARTF_USESHOWWINDOW = 0x00000001;

export interface SandboxLaunchResult {
  exitCode: number | null;
  timedOut: boolean;
  error: string | null;
}

export interface SandboxCommand {
  /** 已拼好的命令行；CreateProcess 会解析可执行文件 */
  commandLine: string;
  cwd: string;
  timeoutMs?: number;
}

export function launchFailure(
  api: Win32SandboxApi | null,
  action: string,
): SandboxLaunchResult {
  const code = api ? Number(api.GetLastError()) : -1;
  return { exitCode: null, timedOut: false, error: `${action}（Win32 错误码 ${code}）` };
}

/** 等待进程退出；超时强制终止并标记 timedOut */
export function waitForProcess(
  api: Win32SandboxApi,
  pi: SandboxProcessInfo,
  timeoutMs: number,
): SandboxLaunchResult {
  const handle = pi.hProcess;
  if (!handle) {
    return { exitCode: null, timedOut: false, error: 'CreateProcess 未返回进程句柄' };
  }
  const wait = Number(api.WaitForSingleObject(handle, timeoutMs));
  let timedOut = false;
  if (wait === WAIT_TIMEOUT) {
    api.TerminateProcess(handle, 1);
    timedOut = true;
  }
  const code: [number] = [0];
  const ok = Boolean(api.GetExitCodeProcess(handle, code));
  if (pi.hThread) api.CloseHandle(pi.hThread);
  api.CloseHandle(handle);
  return { exitCode: ok ? code[0] : null, timedOut, error: null };
}
