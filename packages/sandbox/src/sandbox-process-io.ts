/** 沙箱进程管道/环境块辅助（批次 23 从 sandbox-process.ts 外提，守 260 行预警） */
import type { Win32SandboxApi } from './win32';

const READ_BUFFER_BYTES = 65_536;

export interface PipeSet {
  stdin: { read: bigint; write: bigint };
  stdout: { read: bigint; write: bigint };
  stderr: { read: bigint; write: bigint };
}

export function close(api: Win32SandboxApi, handle: bigint | null | undefined): void {
  if (handle) api.CloseHandle(handle);
}

export function closePipes(api: Win32SandboxApi, pipes: Partial<PipeSet>): void {
  close(api, pipes.stdin?.read);
  close(api, pipes.stdin?.write);
  close(api, pipes.stdout?.read);
  close(api, pipes.stdout?.write);
  close(api, pipes.stderr?.read);
  close(api, pipes.stderr?.write);
}

export async function pump(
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

export function buildEnvBlock(env: Record<string, string>): Buffer {
  const body = Object.keys(env)
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'accent' }))
    .map((key) => `${key}=${env[key]}`)
    .join('\0');
  return Buffer.from(`${body}\0\0`, 'utf16le');
}
