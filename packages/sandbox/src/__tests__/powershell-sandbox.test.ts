import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, type TestContext } from 'vitest';
import { deleteAppContainerProfile } from '../appcontainer';
import { createSandboxHostManager, type SandboxHostManager } from '../host';

/** v5.2 M4：桌面控制 PowerShell 在 AppContainer 内执行（真机；不可用环境跳过） */

const HOST_PATH = fileURLToPath(new URL('../host-entry.mjs', import.meta.url));
const PROFILE = `WBFM.Sandbox.PsTest.${process.pid}`;
const PS = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

function encoded(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

describe.skipIf(process.platform !== 'win32')('v5.2 PowerShell 沙箱边界', () => {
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

  it('授权根可写，外部路径被拒', async (ctx: TestContext) => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-ps-'));
    const inside = join(root, 'inside');
    const outside = join(root, 'outside');
    mkdirSync(inside);
    mkdirSync(outside);
    const manager = createSandboxHostManager({
      hostPath: HOST_PATH,
      nodePath: process.execPath,
      mode: 'appcontainer',
      profileName: PROFILE,
      hostCwd: join(root, 'host'),
      authorizedRoots: () => [inside],
      idleMs: 60_000,
      taskTimeoutMs: 20_000,
    });
    host = manager;
    try {
      await manager.ensureStarted();
    } catch {
      ctx.skip();
      return;
    }

    const insideFile = join(inside, 'ok.txt');
    const writable = await manager.runTask({
      kind: 'powershell',
      command: PS,
      args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded(`Set-Content -LiteralPath '${insideFile}' -Value ok -Encoding UTF8`)],
      cwd: inside,
    });
    expect(writable.exitCode).toBe(0);
    expect(existsSync(insideFile)).toBe(true);

    const outsideFile = join(outside, 'bad.txt');
    const denied = await manager.runTask({
      kind: 'powershell',
      command: PS,
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        encoded(
          `$ErrorActionPreference='Stop';try{Set-Content -LiteralPath '${outsideFile}' -Value bad}catch{exit 7}`,
        ),
      ],
      cwd: inside,
    });
    expect(denied.exitCode).toBe(7);
    expect(existsSync(outsideFile)).toBe(false);
  });
});
