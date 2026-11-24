import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSandboxHostManager, type SandboxHostManager } from '../host';

/** v5.2 M1：宿主生命周期与任务（M1 用普通 spawn，不启用 AppContainer） */

const HOST_PATH = fileURLToPath(new URL('../host-entry.mjs', import.meta.url));

function manager(options: { idleMs?: number; taskTimeoutMs?: number } = {}): SandboxHostManager {
  return createSandboxHostManager({
    hostPath: HOST_PATH,
    nodePath: process.execPath,
    mode: 'app_layer',
    idleMs: options.idleMs ?? 60_000,
    taskTimeoutMs: options.taskTimeoutMs ?? 5_000,
  });
}

describe('v5.2 沙箱宿主管理器', () => {
  let cwd: string;
  let host: SandboxHostManager;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'wbfm-sandbox-'));
    host = manager();
  });

  afterEach(async () => {
    await host.shutdown('quit');
    try {
      rmSync(cwd, { recursive: true, force: true });
    } catch {
      // Windows 下 taskkill 异步回收句柄，临时目录留给系统清理
    }
  });

  it('执行命令并转发 stdout，复用同一宿主', async () => {
    let output = '';
    const result = await host.runTask({
      kind: 'cli',
      command: process.execPath,
      args: ['-e', 'process.stdout.write("hi")'],
      cwd,
      onStdout: (chunk) => {
        output += chunk;
      },
    });
    expect(result.exitCode).toBe(0);
    expect(output).toBe('hi');
    expect(result.mode).toBe('app_layer');

    const firstHostId = host.status().hostId;
    expect(host.status().state).toBe('running');
    await host.runTask({
      kind: 'cli',
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd,
    });
    expect(host.status().hostId).toBe(firstHostId);
  });

  it('任务超时被拒绝并终止', async () => {
    const slow = manager({ taskTimeoutMs: 200 });
    try {
      await expect(
        slow.runTask({
          kind: 'cli',
          command: process.execPath,
          args: ['-e', 'setTimeout(() => {}, 10000)'],
          cwd,
          timeoutMs: 200,
        }),
      ).rejects.toMatchObject({ code: 'SANDBOX_TASK_TIMEOUT' });
    } finally {
      await slow.shutdown('reset');
    }
  });

  it('空闲后回收宿主', async () => {
    const idle = manager({ idleMs: 100 });
    try {
      await idle.runTask({
        kind: 'cli',
        command: process.execPath,
        args: ['-e', 'process.exit(0)'],
        cwd,
      });
      const deadline = Date.now() + 3_000;
      while (idle.status().state !== 'stopped' && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(idle.status().state).toBe('stopped');
    } finally {
      await idle.shutdown('quit');
    }
  });
});
