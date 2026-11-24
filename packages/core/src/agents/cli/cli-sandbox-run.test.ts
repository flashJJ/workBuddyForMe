import { describe, expect, it, vi } from 'vitest';
import type { SandboxRunRequest, SandboxTaskRunner } from '@wbfm/shared/schemas';
import { createCliSubagentProvider } from './cli-subagent-provider';

/** v5.2 M3：CLI 经 SandboxTaskRunner 执行（不真正启动进程） */

function runnerOf(
  handler: (request: SandboxRunRequest) => Promise<void>,
): SandboxTaskRunner & { requests: SandboxRunRequest[] } {
  const requests: SandboxRunRequest[] = [];
  return {
    requests,
    available: () => true,
    async run(request) {
      requests.push(request);
      await handler(request);
      return {
        exitCode: 0,
        cancelled: false,
        timedOut: false,
        mode: 'appcontainer',
        error: null,
      };
    },
    async shutdown() {},
  };
}

function providerOf(
  sandbox: SandboxTaskRunner,
  extra: { assertCwdAllowed?: (cwd: string) => void } = {},
) {
  return createCliSubagentProvider({
    id: 'local-cli',
    label: 'sandbox',
    command: process.execPath,
    args: ['agent.js'],
    timeoutMs: 5_000,
    maxOutputBytes: 2_048,
    sandbox,
    ...extra,
  });
}

describe('v5.2 CLI 沙箱执行', () => {
  it('stdout 走 CLI 协议，run 帧经 stdin 下发', async () => {
    const runner = runnerOf(async (request) => {
      request.onStdout('{"type":"delta","text":"hello "}\n');
      request.onStdout('{"type":"delta","text":"world"}\n');
      request.onStdout('{"type":"done","summary":"ok"}\n');
    });
    const result = await providerOf(runner).run({ goal: '写 README', cwd: process.cwd() });
    expect(result.status).toBe('done');
    expect(result.summary).toBe('ok');
    expect(runner.requests).toHaveLength(1);
    expect(runner.requests[0]!.stdin).toContain('"type":"run"');
    expect(runner.requests[0]!.env?.SystemRoot).toBe(process.env.SystemRoot);
  });

  it('cwd 被 FileGuard 拒绝时不启动任务', async () => {
    const runner = runnerOf(async () => undefined);
    const result = await providerOf(runner, {
      assertCwdAllowed: () => {
        throw new Error('路径不在授权工作区');
      },
    }).run({ goal: 'x', cwd: process.cwd() });
    expect(result.status).toBe('failed');
    expect(result.errorCode).toBe('cwd_denied');
    expect(runner.requests).toHaveLength(0);
  });

  it('permission 由宿主回调审批，缺省拒绝', async () => {
    const runner = runnerOf(async (request) => {
      request.onStdout('{"type":"permission","id":"p1","title":"写入"}\n');
      const allow = await request.requestPermission?.({ id: 'p1', title: '写入' });
      request.onStdout(
        `{"type":"done","summary":"${allow ? 'allowed' : 'denied'}"}\n`,
      );
    });
    const denied = await providerOf(runner).run({ goal: 'x', cwd: process.cwd() });
    expect(denied.summary).toBe('denied');

    const requestPermission = vi.fn(async () => true);
    const allowed = await providerOf(runnerOf(async (request) => {
      const allow = await request.requestPermission?.({ id: 'p1', title: '写入' });
      request.onStdout(`{"type":"done","summary":"${allow ? 'allowed' : 'denied'}"}\n`);
    })).run({ goal: 'x', cwd: process.cwd(), requestPermission });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(allowed.summary).toBe('allowed');
  });

  it('外部取消收敛为 cancelled', async () => {
    const runner = runnerOf(
      (request) =>
        new Promise<void>((resolve) => {
          request.signal?.addEventListener('abort', () => resolve(), { once: true });
        }),
    );
    const controller = new AbortController();
    const pending = providerOf(runner).run({ goal: 'x', cwd: process.cwd() }, controller.signal);
    controller.abort();
    const result = await pending;
    expect(result.status).toBe('cancelled');
  });
});
