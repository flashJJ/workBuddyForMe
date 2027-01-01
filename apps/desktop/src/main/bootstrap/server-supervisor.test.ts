import { describe, expect, it, vi } from 'vitest';
import type { ManagedServer } from '../server-manager';
import { createServerSupervisor } from './server-supervisor';

function server(port = 5000): ManagedServer {
  return { url: `http://127.0.0.1:${port}`, token: 't', port, stop: vi.fn(async () => undefined) };
}

describe('托管服务监督（REL-03）', () => {
  it('非主动退出后重启成功，更新 server 并刷新窗口', async () => {
    let current = server();
    const setServer = vi.fn((next: ManagedServer) => { current = next; });
    const restart = vi.fn(async () => server(5001));
    const reloadWindows = vi.fn();
    const onFatal = vi.fn();
    const supervisor = createServerSupervisor({
      getServer: () => current,
      setServer,
      restart,
      reloadWindows,
      onFatal,
      backoffMs: [0],
      sleep: async () => undefined,
    });
    await supervisor.handleUnexpectedExit({ code: 1, signal: null });
    expect(restart).toHaveBeenCalledTimes(1);
    expect(setServer).toHaveBeenCalledTimes(1);
    expect(reloadWindows).toHaveBeenCalledTimes(1);
    expect(current.port).toBe(5001);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('连续重启失败达到上限后 onFatal，不再无限重试', async () => {
    const current = server();
    const restart = vi.fn(async () => { throw new Error('health timeout'); });
    const onFatal = vi.fn();
    const supervisor = createServerSupervisor({
      getServer: () => current,
      setServer: vi.fn(),
      restart,
      reloadWindows: vi.fn(),
      onFatal,
      maxRestarts: 3,
      backoffMs: [0],
      sleep: async () => undefined,
    });
    await supervisor.handleUnexpectedExit({ code: 1, signal: null });
    // 连续失败是异步递归，等待最后一次 onFatal
    await vi.waitFor(() => expect(onFatal).toHaveBeenCalledTimes(1));
    expect(restart).toHaveBeenCalledTimes(3);
    expect(supervisor.attempts()).toBe(3);
  });

  it('stop 后不再重启', async () => {
    const current = server();
    const restart = vi.fn(async () => server(5001));
    const supervisor = createServerSupervisor({
      getServer: () => current,
      setServer: vi.fn(),
      restart,
      reloadWindows: vi.fn(),
      onFatal: vi.fn(),
      backoffMs: [0],
      sleep: async () => undefined,
    });
    supervisor.stop();
    await supervisor.handleUnexpectedExit();
    expect(restart).not.toHaveBeenCalled();
  });
});
