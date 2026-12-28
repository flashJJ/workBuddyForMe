import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSandboxHostManager, type SandboxHostManager } from '../host';

/** v5.2 M1：宿主生命周期与任务（M1 用普通 spawn，不启用 AppContainer） */

const HOST_PATH = fileURLToPath(new URL('../host-entry.mjs', import.meta.url));

function manager(
  options: {
    idleMs?: number;
    taskTimeoutMs?: number;
    hostPath?: string;
    restartLimit?: number;
    restartWindowMs?: number;
  } = {},
): SandboxHostManager {
  return createSandboxHostManager({
    hostPath: options.hostPath ?? HOST_PATH,
    nodePath: process.execPath,
    mode: 'app_layer',
    idleMs: options.idleMs ?? 60_000,
    taskTimeoutMs: options.taskTimeoutMs ?? 5_000,
    ...(options.restartLimit === undefined ? {} : { restartLimit: options.restartLimit }),
    ...(options.restartWindowMs === undefined ? {} : { restartWindowMs: options.restartWindowMs }),
  });
}

/** 收到 hello 后上报 ready，收到任务帧（第 2 个数据帧）即崩溃退出 */
function crashHostScript(dir: string): string {
  const file = join(dir, 'crash-host.mjs');
  writeFileSync(
    file,
    [
      'let lines = 0;',
      'process.stdin.on("data", (chunk) => {',
      '  for (const line of chunk.toString().split("\\n")) {',
      '    if (line.trim() && ++lines >= 2) process.exit(3);',
      '  }',
      '});',
      'process.stdout.write(JSON.stringify({ type: "ready", hostId: "crash", pid: process.pid, mode: "app_layer" }) + "\\n");',
    ].join('\n'),
  );
  return file;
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

  it('并发 ensureStarted 单飞：只启动一个宿主进程', async () => {
    let started = 0;
    const concurrent = createSandboxHostManager({
      hostPath: HOST_PATH,
      nodePath: process.execPath,
      mode: 'app_layer',
      idleMs: 60_000,
      taskTimeoutMs: 5_000,
      onAudit: (event) => {
        if (event.kind === 'sandbox_host_started') started += 1;
      },
    });
    try {
      const [first, second] = await Promise.all([
        concurrent.ensureStarted(),
        concurrent.ensureStarted(),
      ]);
      expect(first.pid).toBeTruthy();
      expect(second.pid).toBe(first.pid);
      expect(started).toBe(1);
      expect(concurrent.status().state).toBe('running');
    } finally {
      await concurrent.shutdown('quit');
    }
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

  it('宿主崩溃时任务失败并记录重启次数', async () => {
    const crash = manager({ hostPath: crashHostScript(cwd) });
    try {
      await expect(
        crash.runTask({
          kind: 'cli',
          command: process.execPath,
          args: ['-e', 'process.exit(0)'],
          cwd,
        }),
      ).rejects.toMatchObject({ code: 'SANDBOX_PROTOCOL_ERROR' });
      expect(crash.status().restarts).toBe(1);
      expect(crash.status().state).toBe('stopped');
    } finally {
      await crash.shutdown('quit');
    }
  });

  it('窗口内连续崩溃超过上限后标记不可用', async () => {
    const crash = manager({
      hostPath: crashHostScript(cwd),
      restartLimit: 2,
      restartWindowMs: 60_000,
    });
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expect(
          crash.runTask({
            kind: 'cli',
            command: process.execPath,
            args: ['-e', 'process.exit(0)'],
            cwd,
          }),
        ).rejects.toMatchObject({ code: 'SANDBOX_PROTOCOL_ERROR' });
      }
      expect(crash.status().restarts).toBe(2);
      expect(crash.status().state).toBe('unavailable');
      await expect(crash.ensureStarted()).rejects.toMatchObject({ code: 'SANDBOX_UNAVAILABLE' });
    } finally {
      await crash.shutdown('quit');
    }
  });

  it('接续启动的慢任务不会被上一轮空闲定时器误杀', async () => {
    const idle = manager({ idleMs: 300, taskTimeoutMs: 5_000 });
    try {
      await idle.runTask({
        kind: 'cli',
        command: process.execPath,
        args: ['-e', 'process.exit(0)'],
        cwd,
      });
      const second = await idle.runTask({
        kind: 'cli',
        command: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 900)'],
        cwd,
        timeoutMs: 4_000,
      });
      expect(second.exitCode).toBe(0);
      expect(idle.status().state).toBe('running');
    } finally {
      await idle.shutdown('quit');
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
