/**
 * Win32 沙箱原语（v5.2 M2）。
 *
 * 仅 Windows + koffi 可用时返回 API；其余情况 `getWin32()` 返回 null，
 * 上层据此降级到 Low IL 或普通 spawn，绝不静默越过沙箱。
 * 指针类参数统一用 `[null]` 数组接收，koffi 会回填 BigInt 指针。
 */
import koffi from 'koffi';

export interface SandboxLaunchResult {
  exitCode: number | null;
  timedOut: boolean;
  error: string | null;
}

/** CreateProcess 的 STARTUPINFO（普通）或 STARTUPINFOEX（含属性列表） */
export type StartupInfoArgs = Record<string, unknown>;

export interface SandboxProcessInfo {
  hProcess?: bigint;
  hThread?: bigint;
  dwProcessId?: number;
  dwThreadId?: number;
}

export interface SandboxCommand {
  /** 已拼好的命令行；CreateProcess 会解析可执行文件 */
  commandLine: string;
  cwd: string;
  timeoutMs?: number;
}

type OutPointer = [bigint | null];
type OutSize = [number | bigint];

export interface Win32SandboxApi {
  CreateAppContainerProfile: (
    name: string,
    displayName: string,
    description: string,
    capabilities: null,
    count: number,
    sid: OutPointer,
  ) => number;
  DeriveAppContainerSidFromAppContainerName: (name: string, sid: OutPointer) => number;
  DeleteAppContainerProfile: (name: string) => number;
  ConvertSidToStringSidW: (sid: bigint, str: OutPointer) => boolean;
  ConvertStringSidToSidW: (sid: string, out: OutPointer) => boolean;
  LocalFree: (ptr: bigint) => bigint;
  CreateProcessW: (
    app: string | null,
    cmd: string,
    pa: null,
    ta: null,
    inherit: boolean,
    flags: number,
    env: null,
    cwd: string,
    si: StartupInfoArgs,
    pi: SandboxProcessInfo,
  ) => boolean;
  CreateProcessAsUserW: (
    token: bigint,
    app: string | null,
    cmd: string,
    pa: null,
    ta: null,
    inherit: boolean,
    flags: number,
    env: null,
    cwd: string,
    si: StartupInfoArgs,
    pi: SandboxProcessInfo,
  ) => boolean;
  InitializeProcThreadAttributeList: (
    list: unknown,
    count: number,
    flags: number,
    size: OutSize,
  ) => boolean;
  UpdateProcThreadAttribute: (
    list: unknown,
    flags: number,
    attr: number,
    value: Buffer,
    size: number,
    prev: null,
    ret: null,
  ) => boolean;
  DeleteProcThreadAttributeList: (list: unknown) => void;
  OpenProcessToken: (process: bigint, access: number, token: OutPointer) => boolean;
  CreateRestrictedToken: (
    token: bigint,
    flags: number,
    disableCount: number,
    disableSids: null,
    privCount: number,
    privs: null,
    restrictCount: number,
    restrictSids: null,
    newToken: OutPointer,
  ) => boolean;
  SetTokenInformation: (token: bigint, cls: number, info: Buffer, len: number) => boolean;
  GetCurrentProcess: () => bigint;
  WaitForSingleObject: (handle: bigint, ms: number) => number;
  GetExitCodeProcess: (handle: bigint, code: [number]) => boolean;
  TerminateProcess: (handle: bigint, code: number) => boolean;
  CloseHandle: (handle: bigint) => boolean;
  GetLastError: () => number;
  alloc: (type: string, size: number) => unknown;
  sizes: {
    startupInfo: number;
    startupInfoEx: number;
    securityCapabilities: number;
  };
}

export const WAIT_TIMEOUT = 258;

let apiCache: Win32SandboxApi | null | undefined;

function loadApi(): Win32SandboxApi {
  const kernel32 = koffi.load('kernel32.dll');
  const advapi32 = koffi.load('advapi32.dll');
  const userenv = koffi.load('userenv.dll');
  const STARTUPINFOW = koffi.struct('WBFM_STARTUPINFOW', {
    cb: 'uint32',
    lpReserved: 'str16',
    lpDesktop: 'str16',
    lpTitle: 'str16',
    dwX: 'uint32',
    dwY: 'uint32',
    dwXSize: 'uint32',
    dwYSize: 'uint32',
    dwXCountChars: 'uint32',
    dwYCountChars: 'uint32',
    dwFillAttribute: 'uint32',
    dwFlags: 'uint32',
    wShowWindow: 'uint16',
    cbReserved2: 'uint16',
    lpReserved2: 'void *',
    hStdInput: 'void *',
    hStdOutput: 'void *',
    hStdError: 'void *',
  });
  const STARTUPINFOEXW = koffi.struct('WBFM_STARTUPINFOEXW', {
    StartupInfo: STARTUPINFOW,
    lpAttributeList: 'void *',
  });
  const SECURITY_CAPABILITIES = koffi.struct('WBFM_SECURITY_CAPABILITIES', {
    AppContainerSid: 'void *',
    Capabilities: 'void *',
    CapabilityCount: 'uint32',
    Reserved: 'uint32',
  });
  koffi.struct('WBFM_PROCESS_INFORMATION', {
    hProcess: 'void *',
    hThread: 'void *',
    dwProcessId: 'uint32',
    dwThreadId: 'uint32',
  });

  return {
    CreateAppContainerProfile: userenv.func(
      'long __stdcall CreateAppContainerProfile(str16 name, str16 displayName, str16 description, void *capabilities, uint32 count, _Out_ void **sid)',
    ) as unknown as Win32SandboxApi['CreateAppContainerProfile'],
    DeriveAppContainerSidFromAppContainerName: userenv.func(
      'long __stdcall DeriveAppContainerSidFromAppContainerName(str16 name, _Out_ void **sid)',
    ) as unknown as Win32SandboxApi['DeriveAppContainerSidFromAppContainerName'],
    DeleteAppContainerProfile: userenv.func(
      'long __stdcall DeleteAppContainerProfile(str16 name)',
    ) as unknown as Win32SandboxApi['DeleteAppContainerProfile'],
    ConvertSidToStringSidW: advapi32.func(
      'bool __stdcall ConvertSidToStringSidW(void *sid, _Out_ void **str)',
    ) as unknown as Win32SandboxApi['ConvertSidToStringSidW'],
    ConvertStringSidToSidW: advapi32.func(
      'bool __stdcall ConvertStringSidToSidW(str16 sid, _Out_ void **sidPtr)',
    ) as unknown as Win32SandboxApi['ConvertStringSidToSidW'],
    LocalFree: kernel32.func(
      'void * __stdcall LocalFree(void *mem)',
    ) as unknown as Win32SandboxApi['LocalFree'],
    CreateProcessW: kernel32.func(
      'bool __stdcall CreateProcessW(str16 app, str16 cmd, void *pa, void *ta, bool inherit, uint32 flags, void *env, str16 cwd, _Inout_ WBFM_STARTUPINFOEXW *si, _Out_ WBFM_PROCESS_INFORMATION *pi)',
    ) as unknown as Win32SandboxApi['CreateProcessW'],
    CreateProcessAsUserW: advapi32.func(
      'bool __stdcall CreateProcessAsUserW(void *token, str16 app, str16 cmd, void *pa, void *ta, bool inherit, uint32 flags, void *env, str16 cwd, _Inout_ WBFM_STARTUPINFOW *si, _Out_ WBFM_PROCESS_INFORMATION *pi)',
    ) as unknown as Win32SandboxApi['CreateProcessAsUserW'],
    InitializeProcThreadAttributeList: kernel32.func(
      'bool __stdcall InitializeProcThreadAttributeList(void *list, uint32 count, uint32 flags, _Inout_ size_t *size)',
    ) as unknown as Win32SandboxApi['InitializeProcThreadAttributeList'],
    UpdateProcThreadAttribute: kernel32.func(
      'bool __stdcall UpdateProcThreadAttribute(void *list, uint32 flags, size_t attr, void *value, size_t size, void *prev, void *ret)',
    ) as unknown as Win32SandboxApi['UpdateProcThreadAttribute'],
    DeleteProcThreadAttributeList: kernel32.func(
      'void __stdcall DeleteProcThreadAttributeList(void *list)',
    ) as unknown as Win32SandboxApi['DeleteProcThreadAttributeList'],
    OpenProcessToken: advapi32.func(
      'bool __stdcall OpenProcessToken(void *process, uint32 access, _Out_ void **token)',
    ) as unknown as Win32SandboxApi['OpenProcessToken'],
    CreateRestrictedToken: advapi32.func(
      'bool __stdcall CreateRestrictedToken(void *token, uint32 flags, uint32 disableCount, void *disableSids, uint32 privCount, void *privs, uint32 restrictCount, void *restrictSids, _Out_ void **newToken)',
    ) as unknown as Win32SandboxApi['CreateRestrictedToken'],
    SetTokenInformation: advapi32.func(
      'bool __stdcall SetTokenInformation(void *token, uint32 cls, void *info, uint32 len)',
    ) as unknown as Win32SandboxApi['SetTokenInformation'],
    GetCurrentProcess: kernel32.func(
      'void * __stdcall GetCurrentProcess()',
    ) as unknown as Win32SandboxApi['GetCurrentProcess'],
    WaitForSingleObject: kernel32.func(
      'uint32 __stdcall WaitForSingleObject(void *handle, uint32 ms)',
    ) as unknown as Win32SandboxApi['WaitForSingleObject'],
    GetExitCodeProcess: kernel32.func(
      'bool __stdcall GetExitCodeProcess(void *process, _Out_ uint32 *code)',
    ) as unknown as Win32SandboxApi['GetExitCodeProcess'],
    TerminateProcess: kernel32.func(
      'bool __stdcall TerminateProcess(void *process, uint32 code)',
    ) as unknown as Win32SandboxApi['TerminateProcess'],
    CloseHandle: kernel32.func(
      'bool __stdcall CloseHandle(void *handle)',
    ) as unknown as Win32SandboxApi['CloseHandle'],
    GetLastError: kernel32.func(
      'uint32 __stdcall GetLastError()',
    ) as unknown as Win32SandboxApi['GetLastError'],
    alloc: (type, size) => koffi.alloc(type, size),
    sizes: {
      startupInfo: koffi.sizeof(STARTUPINFOW),
      startupInfoEx: koffi.sizeof(STARTUPINFOEXW),
      securityCapabilities: koffi.sizeof(SECURITY_CAPABILITIES),
    },
  };
}

/** 非 Windows 或 FFI 加载失败返回 null（结果按进程缓存） */
export function getWin32(): Win32SandboxApi | null {
  if (apiCache !== undefined) return apiCache;
  if (process.platform !== 'win32') {
    apiCache = null;
    return apiCache;
  }
  try {
    apiCache = loadApi();
  } catch {
    // 缺少 koffi 原生绑定或系统 DLL 不可用：交给上层降级
    apiCache = null;
  }
  return apiCache;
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
