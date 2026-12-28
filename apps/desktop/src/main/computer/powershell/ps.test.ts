import { describe, expect, it } from 'vitest';
import type { execFile } from 'node:child_process';
import type { SandboxRunRequest, SandboxTaskRunner } from '@wbfm/shared/schemas';
import { createPowerShellRunner } from '../ps';

/** v5.2 M4：PowerShell 经沙箱执行（用假 runner 断言参数与错误映射） */

function sandboxOf(
  outcome: Partial<Awaited<ReturnType<SandboxTaskRunner['run']>>> = {},
  emit: (request: SandboxRunRequest) => void = (request) => request.onStdout('ok'),
): SandboxTaskRunner {
  return {
    available: () => true,
    async run(request) {
      emit(request);
      return {
        exitCode: 0,
        cancelled: false,
        timedOut: false,
        mode: 'appcontainer',
        error: null,
        ...outcome,
      };
    },
    async shutdown() {},
  };
}

describe('v5.2 沙箱 PowerShell', () => {
  it('EncodedCommand 与参数编码保持原协议', async () => {
    let captured: SandboxRunRequest | null = null;
    const runner = createPowerShellRunner({
      sandbox: sandboxOf({}, (request) => {
        captured = request;
        request.onStdout('窗口列表');
      }),
      sandboxCwd: 'C:\\temp\\sandbox',
    });
    const output = await runner('Write-Output $args[0]', ['窗口']);
    expect(output).toBe('窗口列表');
    expect(captured).not.toBeNull();
    expect(captured!.command).toContain('powershell.exe');
    expect(captured!.cwd).toBe('C:\\temp\\sandbox');
    const decoded = Buffer.from(captured!.args.at(-1)!, 'base64').toString('utf16le');
    expect(decoded).toContain('Write-Output $args[0]');
    expect(decoded).toContain(Buffer.from(JSON.stringify(['窗口']), 'utf8').toString('base64'));
  });

  it('非零退出映射为失败并带 stderr', async () => {
    const runner = createPowerShellRunner({
      sandbox: sandboxOf({ exitCode: 1 }, (request) => request.onStderr('boom')),
    });
    await expect(runner('throw "x"')).rejects.toThrow(/PowerShell 执行失败：boom/);
  });

  it('超时与取消分别映射', async () => {
    const timeout = createPowerShellRunner({
      timeoutMs: 10,
      sandbox: sandboxOf({ timedOut: true }),
    });
    await expect(timeout('x')).rejects.toThrow(/超时（10ms）/);

    const cancelled = createPowerShellRunner({
      sandbox: sandboxOf({ cancelled: true }),
    });
    await expect(cancelled('x')).rejects.toThrow(/已取消/);
  });

  it('直连 PowerShell 隐藏控制台窗口（windowsHide: true），避免观察探测闪黑框', async () => {
    let options: Record<string, unknown> | null = null;
    const execFileImpl = ((_file: string, _args: string[], opts: Record<string, unknown>, cb: (
      err: Error | null, stdout: string, stderr: string,
    ) => void) => {
      options = opts;
      cb(null, '窗口列表', '');
      return { once: () => undefined };
    }) as unknown as typeof execFile;
    const runner = createPowerShellRunner({ execFileImpl });
    await expect(runner('Write-Output ok')).resolves.toBe('窗口列表');
    expect(options).toMatchObject({ windowsHide: true });
  });
});
