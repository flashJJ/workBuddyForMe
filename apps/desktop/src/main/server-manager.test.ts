import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChildProcess, ForkOptions } from 'node:child_process';
import { INTERNAL_CONTROL_TOKEN_HEADER } from '@wbfm/shared/schemas';
import { startManagedServer, stopChild } from './server-manager';

interface ForkCall {
  serverPath: string;
  args: string[];
  options: ForkOptions;
}

function makeFakeChild(): { child: ChildProcess; emitter: EventEmitter; calls: ForkCall[] } {
  const calls: ForkCall[] = [];
  const emitter = new EventEmitter();
  const kill = vi.fn((signal?: string) => {
    queueMicrotask(() => emitter.emit('exit', signal === 'SIGKILL' ? 137 : 0));
    return true;
  });
  const child = {
    pid: 4321,
    killed: false,
    exitCode: null,
    stdout: null,
    stderr: null,
    kill: kill as unknown as ChildProcess['kill'],
    on: emitter.on.bind(emitter),
    once: emitter.once.bind(emitter),
    emit: emitter.emit.bind(emitter),
  } as unknown as ChildProcess;
  // 真实 ChildProcess 在 exit 后 exitCode/signalCode 会更新；fake 同步一次，便于恢复逻辑判已退出。
  const rawEmit = emitter.emit.bind(emitter);
  emitter.emit = ((event: string | symbol, ...args: unknown[]) => {
    if (event === 'exit') {
      (child as { exitCode: number | null }).exitCode = (args[0] as number | null) ?? 0;
    }
    return rawEmit(event, ...args);
  }) as EventEmitter['emit'];
  return { child, emitter, calls };
}

describe('server-manager 生命周期（TR-30.1）', () => {
  const tempDirs: string[] = [];
  const makeDir = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wbfm-desktop-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    tempDirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  });

  it('fork 时注入端口/token/数据根/托管标记与 cipher 引导，就绪后返回实例', async () => {
    const userDataDir = makeDir();
    const { child } = makeFakeChild();
    const forkImpl = vi.fn((serverPath: string, _args: string[], _options: ForkOptions) => {
      expect(serverPath).toBe('/fake/server.js');
      return child;
    });
    const waitImpl = vi.fn(async () => undefined);
    const onForked = vi.fn();
    const onHealthy = vi.fn();

    const internalToken = 'a'.repeat(64);
    const server = await startManagedServer({
      userDataDir,
      serverPath: '/fake/server.js',
      cipher: { url: 'http://127.0.0.1:53000', token: 'cipher-tok' },
      internalToken,
      forkImpl,
      waitImpl,
      portPicker: async () => 51999,
      onForked,
      onHealthy,
    });

    expect(server.url).toBe('http://127.0.0.1:51999');
    expect(server.token).toMatch(/^[0-9a-f]{48}$/);
    expect(waitImpl).toHaveBeenCalledWith(server.url, server.token, expect.objectContaining({ timeoutMs: 30000 }));
    expect(onForked).toHaveBeenCalledTimes(1);
    expect(onHealthy).toHaveBeenCalledTimes(1);

    const options = forkImpl.mock.calls[0]?.[2] as ForkOptions;
    expect(options.env?.PORT).toBe('51999');
    expect(options.env?.HOSTNAME).toBe('127.0.0.1');
    expect(options.env?.WBFM_SERVER_MANAGED).toBe('1');
    expect(options.env?.WBFM_TOKEN).toBe(server.token);
    expect(options.env?.WBFM_INTERNAL_CONTROL_TOKEN).toBe(internalToken);
    expect(options.env?.WBFM_DATA_ROOT).toBe(path.join(userDataDir, 'data'));
    expect(options.execArgv?.some((a) => String(a).includes('cipher-bootstrap.cjs'))).toBe(true);

    const bootstrap = readFileSync(path.join(userDataDir, 'cipher-bootstrap.cjs'), 'utf8');
    expect(bootstrap).toContain('http://127.0.0.1:53000');
    expect(bootstrap).toContain('cipher-tok');
  });

  it('监听契约：即使 process.env.HOSTNAME 非回环也强制 127.0.0.1，并生成 32 字节内部凭证', async () => {
    const userDataDir = makeDir();
    const { child } = makeFakeChild();
    const previousHostname = process.env.HOSTNAME;
    process.env.HOSTNAME = '0.0.0.0';
    let forkOptions: ForkOptions | undefined;
    try {
      await startManagedServer({
        userDataDir,
        serverPath: '/fake/server.js',
        cipher: { url: 'http://127.0.0.1:53000', token: 'cipher-tok' },
        forkImpl: (_p, _a, options) => {
          forkOptions = options;
          return child;
        },
        waitImpl: async () => undefined,
        portPicker: async () => 52001,
      });
    } finally {
      if (previousHostname === undefined) delete process.env.HOSTNAME;
      else process.env.HOSTNAME = previousHostname;
    }
    expect(forkOptions?.env?.HOSTNAME).toBe('127.0.0.1');
    expect(forkOptions?.env?.WBFM_INTERNAL_CONTROL_TOKEN).toMatch(/^[0-9a-f]{64}$/);
  });

  it('健康检查失败时回收已 fork 的服务子进程（不留孤儿）', async () => {
    const userDataDir = makeDir();
    const { child } = makeFakeChild();
    const stopImpl = vi.fn(async () => undefined);
    await expect(
      startManagedServer({
        userDataDir,
        serverPath: '/fake/server.js',
        cipher: { url: 'http://127.0.0.1:53000', token: 'cipher-tok' },
        forkImpl: () => child,
        waitImpl: async () => {
          throw new Error('托管服务在 30000ms 内未就绪');
        },
        stopImpl,
        portPicker: async () => 51999,
      }),
    ).rejects.toThrow('未就绪');
    expect(stopImpl).toHaveBeenCalledWith(child);
  });

  it('stop 先 SIGTERM 并在退出时 resolve（TR-30.1）', async () => {
    const { child } = makeFakeChild();
    await stopChild(child, { timeoutMs: 1000, platform: 'linux' });
    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('v7.70 REL-03：优雅停止先请求内部 shutdown，等子进程退出，不走强杀', async () => {
    const userDataDir = makeDir();
    const { child, emitter } = makeFakeChild();
    const internalToken = 'b'.repeat(64);
    const stopImpl = vi.fn(async () => undefined);
    const onExit = vi.fn();
    const shutdownFetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toContain('/api/internal/v1/shutdown');
      expect((init?.headers as Record<string, string>)[INTERNAL_CONTROL_TOKEN_HEADER]).toBe(internalToken);
      expect(init?.headers).not.toHaveProperty('x-wbfm-token');
      queueMicrotask(() => emitter.emit('exit', 0));
      return new Response(null, { status: 202 });
    });
    const server = await startManagedServer({
      userDataDir,
      serverPath: '/fake/server.js',
      cipher: { url: 'http://127.0.0.1:53000', token: 'cipher-tok' },
      internalToken,
      forkImpl: () => child,
      waitImpl: async () => undefined,
      stopImpl,
      portPicker: async () => 51999,
      shutdownFetchImpl: shutdownFetchImpl as unknown as typeof fetch,
      gracefulStopTimeoutMs: 500,
      onExit,
    });
    await server.stop();
    expect(shutdownFetchImpl).toHaveBeenCalledTimes(1);
    expect(stopImpl).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
  });

  it('v7.70 REL-03：优雅握手失败/超时回退到原有强杀路径', async () => {
    const userDataDir = makeDir();
    const { child } = makeFakeChild();
    const stopImpl = vi.fn(async () => undefined);
    const server = await startManagedServer({
      userDataDir,
      serverPath: '/fake/server.js',
      cipher: { url: 'http://127.0.0.1:53000', token: 'cipher-tok' },
      forkImpl: () => child,
      waitImpl: async () => undefined,
      stopImpl,
      portPicker: async () => 51999,
      shutdownFetchImpl: (async () => { throw new Error('refused'); }) as unknown as typeof fetch,
      gracefulStopTimeoutMs: 50,
    });
    await server.stop();
    expect(stopImpl).toHaveBeenCalledWith(child);
  });

  it('v7.70 REL-03：运行期非主动退出触发 onExit（监督回调）', async () => {
    const userDataDir = makeDir();
    const { child, emitter } = makeFakeChild();
    const onExit = vi.fn();
    await startManagedServer({
      userDataDir,
      serverPath: '/fake/server.js',
      cipher: { url: 'http://127.0.0.1:53000', token: 'cipher-tok' },
      forkImpl: () => child,
      waitImpl: async () => undefined,
      portPicker: async () => 51999,
      onExit,
    });
    emitter.emit('exit', 7);
    expect(onExit).toHaveBeenCalledWith({ code: 7, signal: null });
  });

  it('win32 用 taskkill /T /F 树杀整棵进程树（TerminateProcess 会遗留 MCP 子进程）', async () => {
    const { child, emitter } = makeFakeChild();
    const killer = new EventEmitter();
    const spawnImpl = vi.fn(() => killer as unknown as ChildProcess);
    const done = stopChild(child, { timeoutMs: 1000, platform: 'win32', spawnImpl });
    await Promise.resolve();
    expect(spawnImpl).toHaveBeenCalledWith('taskkill', ['/pid', '4321', '/T', '/F'], { stdio: 'ignore' });
    emitter.emit('exit', 0); // 模拟树杀后服务进程退出
    await done;
  });
});
