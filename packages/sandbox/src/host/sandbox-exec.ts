/**
 * 沙箱任务直执行（v5.2 M3）：
 * AppContainer / Low IL 下由管理器直接 CreateProcess 启动 CLI 子进程。
 * 不使用宿主嵌套：Windows 在 AppContainer 内创建带管道的子进程会阻塞，
 * 直接启动可稳定拿到 stdio，同时子进程仍持有沙箱令牌。
 */
import { killTree, quoteWindowsArg } from './host-process';
import { startSandboxedProcess } from '../sandbox-process';
import type { AppContainerProfile } from '../appcontainer';

export interface SandboxExecInput {
  mode: 'appcontainer' | 'low_integrity';
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  stdin?: string;
  timeoutMs: number;
  profile?: AppContainerProfile;
  capabilitySids?: string[];
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  requestPermission?: (request: unknown) => Promise<boolean>;
  signal?: AbortSignal;
}

export interface SandboxExecResult {
  exitCode: number | null;
  cancelled: boolean;
  timedOut: boolean;
  pid: number;
  error: string | null;
}

export function executeSandboxedTask(  input: SandboxExecInput,
): Promise<SandboxExecResult> {
  const commandLine = [input.command, ...input.args].map(quoteWindowsArg).join(' ');
  return new Promise<SandboxExecResult>((resolve) => {
    let settled = false;
    let stdoutBuffer = '';
    let pendingPermission: string | null = null;
    let pid = 0;
    let handle: { write(text: string): void; terminate(): void } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: SandboxExecResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      input.signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const stop = (): void => {
      if (pid) killTree(pid);
      handle?.terminate();
    };

    function onAbort(): void {
      stop();
      finish({ exitCode: null, cancelled: true, timedOut: false, pid, error: null });
    }

    const started = startSandboxedProcess(
      {
        commandLine,
        cwd: input.cwd,
        ...(input.env ? { env: input.env } : {}),
        ...(input.profile ? { profile: input.profile } : {}),
        ...(input.capabilitySids ? { capabilitySids: input.capabilitySids } : {}),
        ...(input.mode === 'low_integrity' ? { lowIntegrity: true } : {}),
      },
      {
        onStdout: (chunk) => {
          const text = chunk.toString('utf8');
          input.onStdout?.(text);
          inspectPermissions(text);
        },
        onStderr: (chunk) => input.onStderr?.(chunk.toString('utf8')),
        onExit: (exitCode) =>
          finish({ exitCode, cancelled: false, timedOut: false, pid, error: null }),
      },
    );
    if (!started.ok) {
      finish({
        exitCode: null,
        cancelled: false,
        timedOut: false,
        pid: 0,
        error: started.error,
      });
      return;
    }
    handle = started.process;
    pid = started.process.pid;

    function inspectPermissions(text: string): void {
      stdoutBuffer += text;
      let index = stdoutBuffer.indexOf('\n');
      while (index >= 0) {
        const line = stdoutBuffer.slice(0, index).trim();
        stdoutBuffer = stdoutBuffer.slice(index + 1);
        index = stdoutBuffer.indexOf('\n');
        if (!line) continue;
        let frame: unknown;
        try {
          frame = JSON.parse(line);
        } catch {
          continue;
        }
        const record = frame as { type?: unknown; id?: unknown; title?: unknown; detail?: unknown };
        if (record.type !== 'permission' || typeof record.id !== 'string') continue;
        if (pendingPermission || !input.requestPermission) {
          writePermissionResult(record.id, false);
          continue;
        }
        pendingPermission = record.id;
        void input
          .requestPermission({
            id: record.id,
            title: typeof record.title === 'string' ? record.title : '外部代理请求权限',
            ...(typeof record.detail === 'string' ? { detail: record.detail } : {}),
          })
          .then((allow) => writePermissionResult(record.id as string, allow))
          .catch(() => writePermissionResult(record.id as string, false));
      }
    }

    function writePermissionResult(frameId: string, allow: boolean): void {
      if (pendingPermission === frameId) pendingPermission = null;
      handle?.write(`${JSON.stringify({ type: 'permissionResult', id: frameId, allow })}\n`);
    }

    if (input.stdin) handle.write(input.stdin);
    timer = setTimeout(() => {
      stop();
      finish({ exitCode: null, cancelled: false, timedOut: true, pid, error: null });
    }, input.timeoutMs);

    if (input.signal?.aborted) {
      onAbort();
      return;
    }
    input.signal?.addEventListener('abort', onAbort, { once: true });
  });
}
