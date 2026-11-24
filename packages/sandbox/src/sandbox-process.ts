/**
 * 沙箱进程启动（v5.2 M3）：匿名管道 stdio + AppContainer / Low IL。
 *
 * 宿主必须同时满足「在沙箱令牌内」与「能走 NDJSON stdio」：
 * - CreatePipe 创建三组管道，子端可继承、父端显式去掉继承位（否则永不 EOF）；
 * - STARTF_USESTDHANDLES + bInheritHandles 交给 CreateProcess；
 * - 父端用 koffi 异步 ReadFile/WriteFile 泵数据，避免阻塞主线程。
 */
import {
  getWin32,
  STARTF_USESTDHANDLES,
  type SandboxProcessInfo,
  type Win32SandboxApi,
} from './win32';
import { buildSecurityCapabilities, type AppContainerProfile } from './appcontainer';
import { ensureLowIntegrityToken } from './low-integrity';

const EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
const CREATE_UNICODE_ENVIRONMENT = 0x00000400;
const READ_BUFFER_BYTES = 65_536;

export interface SandboxProcessCallbacks {
  onStdout(chunk: Buffer): void;
  onStderr(chunk: Buffer): void;
  onExit(exitCode: number | null): void;
}

export interface SandboxedProcessHandle {
  pid: number;
  write(text: string): void;
  endInput(): void;
  terminate(): void;
}

export interface SandboxedProcessOptions {
  commandLine: string;
  cwd: string;
  /** 子进程环境；缺省继承调用方 */
  env?: Record<string, string>;
  /** AppContainer 模式（与 lowIntegrity 二选一） */
  profile?: AppContainerProfile;
  capabilitySids?: string[];
  /** Low 完整性降级模式 */
  lowIntegrity?: boolean;
}

export type SandboxProcessStartResult =
  | { ok: true; process: SandboxedProcessHandle }
  | { ok: false; error: string };

interface PipeSet {
  stdin: { read: bigint; write: bigint };
  stdout: { read: bigint; write: bigint };
  stderr: { read: bigint; write: bigint };
}

function close(api: Win32SandboxApi, handle: bigint | null | undefined): void {
  if (handle) api.CloseHandle(handle);
}

function closePipes(api: Win32SandboxApi, pipes: Partial<PipeSet>): void {
  close(api, pipes.stdin?.read);
  close(api, pipes.stdin?.write);
  close(api, pipes.stdout?.read);
  close(api, pipes.stdout?.write);
  close(api, pipes.stderr?.read);
  close(api, pipes.stderr?.write);
}

async function pump(
  api: Win32SandboxApi,
  handle: bigint,
  onChunk: (chunk: Buffer) => void,
): Promise<void> {
  try {
    for (;;) {
      const buffer = Buffer.alloc(READ_BUFFER_BYTES);
      const read: [number] = [0];
      const ok = await api.readFileAsync(handle, buffer, buffer.length, read);
      const count = Number(read[0]);
      if (!ok || count === 0) return;
      onChunk(buffer.subarray(0, count));
    }
  } catch {
    // 管道对端已关闭：按 EOF 处理
  } finally {
    close(api, handle);
  }
}

function buildEnvBlock(env: Record<string, string>): Buffer {
  const body = Object.keys(env)
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'accent' }))
    .map((key) => `${key}=${env[key]}`)
    .join('\0');
  return Buffer.from(`${body}\0\0`, 'utf16le');
}

export function startSandboxedProcess(
  options: SandboxedProcessOptions,
  callbacks: SandboxProcessCallbacks,
): SandboxProcessStartResult {
  const api = getWin32();
  if (!api) return { ok: false, error: 'Win32 API 不可用' };
  if (!options.profile && !options.lowIntegrity) {
    return { ok: false, error: '缺少沙箱令牌配置' };
  }

  const pipes: Partial<PipeSet> = {};
  const created: Array<() => void> = [];
  const makePipe = (slot: 'stdin' | 'stdout' | 'stderr'): boolean => {
    const pipe = api.createInheritablePipe();
    if (!pipe) return false;
    pipes[slot] = pipe;
    created.push(() => close(api, pipe.read), () => close(api, pipe.write));
    return true;
  };
  if (!makePipe('stdin') || !makePipe('stdout') || !makePipe('stderr')) {
    closePipes(api, pipes);
    return { ok: false, error: '创建标准流管道失败' };
  }
  const stdio = pipes as PipeSet;
  // 父端不继承：否则子进程持有 stdin 写端/stdout 读端，EOF 永远不出现
  api.setHandleNonInheritable(stdio.stdin.write);
  api.setHandleNonInheritable(stdio.stdout.read);
  api.setHandleNonInheritable(stdio.stderr.read);

  const startupBase = {
    dwFlags: STARTF_USESTDHANDLES,
    hStdInput: stdio.stdin.read,
    hStdOutput: stdio.stdout.write,
    hStdError: stdio.stderr.write,
  };
  let attributeList: unknown = null;
  let profileCapabilities: Buffer | null = null;
  let startup: Record<string, unknown>;
  let flags = 0;
  if (options.profile) {
    const size: [number | bigint] = [0];
    api.InitializeProcThreadAttributeList(null, 1, 0, size);
    if (Number(size[0]) === 0) {
      closePipes(api, pipes);
      return { ok: false, error: '初始化属性列表尺寸失败' };
    }
    attributeList = api.alloc('uint8_t', Number(size[0]));
    if (!api.InitializeProcThreadAttributeList(attributeList, 1, 0, size)) {
      closePipes(api, pipes);
      return { ok: false, error: '初始化属性列表失败' };
    }
    profileCapabilities = buildSecurityCapabilities(options.profile, options.capabilitySids ?? []);
    if (
      !profileCapabilities ||
      !api.UpdateProcThreadAttribute(
        attributeList,
        0,
        0x00020009,
        profileCapabilities,
        profileCapabilities.length,
        null,
        null,
      )
    ) {
      api.DeleteProcThreadAttributeList(attributeList);
      closePipes(api, pipes);
      return { ok: false, error: '写入安全能力失败' };
    }
    startup = {
      StartupInfo: { cb: api.sizes.startupInfoEx, ...startupBase },
      lpAttributeList: attributeList,
    };
    flags = EXTENDED_STARTUPINFO_PRESENT;
  } else {
    startup = { cb: api.sizes.startupInfo, ...startupBase };
  }

  const token = options.lowIntegrity ? ensureLowIntegrityToken() : null;
  if (options.lowIntegrity && !token) {
    if (attributeList) api.DeleteProcThreadAttributeList(attributeList);
    closePipes(api, pipes);
    return { ok: false, error: 'Low 完整性令牌不可用' };
  }

  const envBlock = options.env ? buildEnvBlock(options.env) : null;
  if (envBlock) flags |= CREATE_UNICODE_ENVIRONMENT;

  const pi: SandboxProcessInfo = {};
  const started = options.profile
    ? api.CreateProcessW(
        null,
        options.commandLine,
        null,
        null,
        true,
        flags,
        envBlock,
        options.cwd,
        startup,
        pi,
      )
    : api.CreateProcessAsUserW(
        token!,
        null,
        options.commandLine,
        null,
        null,
        true,
        flags,
        envBlock,
        options.cwd,
        startup,
        pi,
      );
  if (!started) {
    const error = `启动沙箱进程失败（Win32 错误码 ${Number(api.GetLastError())}）`;
    if (attributeList) api.DeleteProcThreadAttributeList(attributeList);
    closePipes(api, pipes);
    return { ok: false, error };
  }

  // 子端已继承，父进程关闭自己的副本
  close(api, stdio.stdin.read);
  close(api, stdio.stdout.write);
  close(api, stdio.stderr.write);
  if (pi.hThread) api.CloseHandle(pi.hThread);
  const processHandle = pi.hProcess!;
  if (attributeList) api.DeleteProcThreadAttributeList(attributeList);

  let exited = false;
  let stdinClosed = false;
  let writeQueue: Promise<void> = Promise.resolve();
  const closeInput = (): void => {
    if (stdinClosed) return;
    stdinClosed = true;
    close(api, stdio.stdin.write);
  };

  void pump(api, stdio.stdout.read, callbacks.onStdout);
  void pump(api, stdio.stderr.read, callbacks.onStderr);
  void (async () => {
    try {
      await api.waitForExitAsync(processHandle);
      const code: [number] = [0];
      const ok = Boolean(api.GetExitCodeProcess(processHandle, code));
      exited = true;
      api.CloseHandle(processHandle);
      callbacks.onExit(ok ? code[0] : null);
    } catch {
      exited = true;
      callbacks.onExit(null);
    } finally {
      closeInput();
    }
  })();

  return {
    ok: true,
    process: {
      pid: Number(pi.dwProcessId ?? 0),
      write(text) {
        if (stdinClosed) return;
        // 串行化写入，避免多条 NDJSON 交错
        writeQueue = writeQueue.then(async () => {
          if (stdinClosed) return;
          const buffer = Buffer.from(text, 'utf8');
          const written: [number] = [0];
          try {
            await api.writeFileAsync(stdio.stdin.write, buffer, buffer.length, written);
          } catch {
            // 子进程已退出：由 onExit 收敛
          }
        });
      },
      endInput: closeInput,
      terminate() {
        if (exited) return;
        api.TerminateProcess(processHandle, 1);
      },
    },
  };
}
