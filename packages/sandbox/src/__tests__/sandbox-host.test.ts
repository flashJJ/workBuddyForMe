import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, type TestContext } from 'vitest';
import { deleteAppContainerProfile } from '../appcontainer';
import { createSandboxHostManager, type SandboxHostManager } from '../host';

/** v5.2 M3：管理器中直接以 AppContainer 启动 CLI 任务（真机；不可用环境跳过） */

const HOST_PATH = fileURLToPath(new URL('../host-entry.mjs', import.meta.url));
const PROFILE = `WBFM.Sandbox.HostTest.${process.pid}`;

function createHost(inside: string, root: string): SandboxHostManager {
  return createSandboxHostManager({
    hostPath: HOST_PATH,
    nodePath: process.execPath,
    mode: 'appcontainer',
    profileName: PROFILE,
    hostCwd: join(root, 'host'),
    authorizedRoots: () => [inside],
    idleMs: 60_000,
    taskTimeoutMs: 10_000,
  });
}

describe.skipIf(process.platform !== 'win32')('v5.2 沙箱任务执行', () => {
  let host: SandboxHostManager | null = null;
  let root = '';

  afterEach(async () => {
    await host?.shutdown('quit');
    host = null;
    deleteAppContainerProfile(PROFILE);
    if (root) {
      try {
        rmSync(root, { recursive: true, force: true });
      } catch {
        // 子进程句柄延迟回收
      }
    }
  });

  it('授权根可写、外部被拒；stdout 透传', async (ctx: TestContext) => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-host-'));
    const inside = join(root, 'inside');
    const outside = join(root, 'outside');
    mkdirSync(inside);
    mkdirSync(outside);
    const manager = createHost(inside, root);
    host = manager;
    try {
      await manager.ensureStarted();
    } catch {
      ctx.skip();
      return;
    }
    expect(manager.status().mode).toBe('appcontainer');

    const insideFile = join(inside, 'ok.txt');
    const writable = await manager.runTask({
      kind: 'cli',
      command: process.execPath,
      args: [
        '-e',
        'require("node:fs").writeFileSync(process.argv[1], "ok");process.stdout.write("hi")',
        insideFile,
      ],
      cwd: inside,
    });
    expect(writable.exitCode).toBe(0);
    expect(existsSync(insideFile)).toBe(true);

    let output = '';
    const echoed = await manager.runTask({
      kind: 'cli',
      command: process.execPath,
      args: ['-e', 'process.stdout.write("chunk")'],
      cwd: inside,
      onStdout: (chunk) => {
        output += chunk;
      },
    });
    expect(echoed.exitCode).toBe(0);
    expect(output).toBe('chunk');

    const outsideFile = join(outside, 'bad.txt');
    const denied = await manager.runTask({
      kind: 'cli',
      command: process.execPath,
      args: [
        '-e',
        'try{require("node:fs").writeFileSync(process.argv[1],"bad");process.exit(0)}catch{process.exit(9)}',
        outsideFile,
      ],
      cwd: inside,
    });
    expect(denied.exitCode).toBe(9);
    expect(existsSync(outsideFile)).toBe(false);
  });

  it('授权根移除后撤销 AppContainer ACL，旧目录不再可写（B-230）', async (ctx: TestContext) => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-host-'));
    const insideA = join(root, 'inside-a');
    const insideB = join(root, 'inside-b');
    mkdirSync(insideA);
    mkdirSync(insideB);
    let roots = [insideA, insideB];
    const manager = createSandboxHostManager({
      hostPath: HOST_PATH,
      nodePath: process.execPath,
      mode: 'appcontainer',
      profileName: PROFILE,
      hostCwd: join(root, 'host'),
      authorizedRoots: () => roots,
      idleMs: 60_000,
      taskTimeoutMs: 10_000,
    });
    host = manager;
    try {
      await manager.ensureStarted();
    } catch {
      ctx.skip();
      return;
    }
    const writeScript = [
      '-e',
      'try{require("node:fs").writeFileSync(process.argv[1],"ok");process.exit(0)}catch{process.exit(9)}',
    ];
    const before = await manager.runTask({
      kind: 'cli', command: process.execPath, args: [...writeScript, join(insideA, 'a.txt')], cwd: insideA,
    });
    expect(before.exitCode).toBe(0);
    roots = [insideB];
    const after = await manager.runTask({
      kind: 'cli', command: process.execPath, args: [...writeScript, join(insideA, 'b.txt')], cwd: insideA,
    });
    expect(after.exitCode).toBe(9);
    expect(existsSync(join(insideA, 'b.txt'))).toBe(false);
  });

  it('permission 帧透传给管理器并回写子进程', async (ctx: TestContext) => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-host-'));
    const inside = join(root, 'inside');
    mkdirSync(inside);
    const manager = createHost(inside, root);
    host = manager;
    try {
      await manager.ensureStarted();
    } catch {
      ctx.skip();
      return;
    }

    const script = [
      'process.stdout.write(JSON.stringify({type:"permission",id:"p1",title:"需要批准"})+"\\n")',
      'process.stdin.once("data", (data) => {',
      '  const allow = String(data).includes("true")',
      '  process.stdout.write(JSON.stringify({type:"done",summary:allow?"allowed":"denied"})+"\\n");',
      '  process.exit(0)',
      '})',
    ].join(';');
    let output = '';
    let asked = 0;
    const result = await manager.runTask({
      kind: 'cli',
      command: process.execPath,
      args: ['-e', script],
      cwd: inside,
      onStdout: (chunk) => {
        output += chunk;
      },
      requestPermission: async () => {
        asked += 1;
        return true;
      },
    });
    expect(result.exitCode).toBe(0);
    expect(asked).toBe(1);
    expect(output).toContain('"summary":"allowed"');
  });
});
