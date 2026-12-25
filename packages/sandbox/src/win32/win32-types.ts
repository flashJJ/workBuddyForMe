/**
 * v7.35 M2：从 win32-api.ts 纯搬运拆出的 Win32 FFI 类型声明
 * （win32-api.ts / win32.ts 再导出保持公开面不变）。
 */

/** CreateProcess 的 STARTUPINFO（普通）或 STARTUPINFOEX（含属性列表） */
export type StartupInfoArgs = Record<string, unknown>;

export interface SandboxProcessInfo {
  hProcess?: bigint;
  hThread?: bigint;
  dwProcessId?: number;
  dwThreadId?: number;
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
    env: Buffer | null,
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
    env: Buffer | null,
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
  /** 创建可继承的匿名管道（父端需再调用 setHandleNonInheritable） */
  createInheritablePipe: () => { read: bigint; write: bigint } | null;
  setHandleNonInheritable: (handle: bigint) => boolean;
  readFileAsync: (handle: bigint, buffer: Buffer, length: number, read: [number]) => Promise<boolean>;
  writeFileAsync: (
    handle: bigint,
    buffer: Buffer,
    length: number,
    written: [number],
  ) => Promise<boolean>;
  waitForExitAsync: (handle: bigint) => Promise<number>;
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
