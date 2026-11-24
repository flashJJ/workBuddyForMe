import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, type TestContext } from 'vitest';
import type {
  SandboxAuditEvent,
  SandboxRunRequest,
  SandboxTaskRunner,
} from '@wbfm/shared/schemas';
import { createSandboxTaskRunner } from '../cli-runner';
import { detectSandboxMode, resetSandboxModeDetection } from '../sandbox-probe';

/**
 * `pnpm selftest` 的沙箱场景（v5.2 M6）：
 * - [沙箱越界拒绝]：真实 AppContainer 下授权根可写、外部路径被拒；
 * - [沙箱降级]：沙箱不可用时未确认拒绝、确认后应用层执行并写审计。
 * 标题必须保持 `[场景名]` 前缀，scripts/selftest.mjs 按前缀汇总。
 */

const HOST_PATH = fileURLToPath(new URL('../host-entry.mjs', import.meta.url));

function requestOf(cwd: string, args: string[]): SandboxRunRequest {
  return {
    command: process.execPath,
    args,
    cwd,
    timeoutMs: 15_000,
    onStdout: () => undefined,
    onStderr: () => undefined,
  };
}

describe('沙箱自测场景', () => {
  let root = '';
  let runner: SandboxTaskRunner | null = null;

  afterEach(async () => {
    await runner?.shutdown();
    runner = null;
    if (root) {
      try {
        rmSync(root, { recursive: true, force: true });
      } catch {
        // Windows 下进程句柄延迟回收，临时目录留给系统清理
      }
      root = '';
    }
  });

  it('[沙箱越界拒绝] 授权根内可写、授权根外写入失败', async (ctx: TestContext) => {
    if (process.platform !== 'win32') {
      ctx.skip();
      return;
    }
    resetSandboxModeDetection();
    if (detectSandboxMode().mode !== 'appcontainer') {
      ctx.skip();
      return;
    }

    root = mkdtempSync(join(tmpdir(), 'wbfm-sandbox-selftest-'));
    const inside = join(root, 'inside');
    const outside = join(root, 'outside');
    mkdirSync(inside);
    mkdirSync(outside);
    runner = createSandboxTaskRunner({
      hostPath: HOST_PATH,
      mode: 'appcontainer',
      hostCwd: join(root, 'host'),
      authorizedRoots: () => [inside],
      idleMs: 60_000,
    });

    const insideFile = join(inside, 'ok.txt');
    const writable = await runner.run(
      requestOf(inside, [
        '-e',
        'require("node:fs").writeFileSync(process.argv[1], "ok")',
        insideFile,
      ]),
    );
    expect(writable.exitCode).toBe(0);
    expect(existsSync(insideFile)).toBe(true);

    const outsideFile = join(outside, 'bad.txt');
    const denied = await runner.run(
      requestOf(
        inside,
        [
          '-e',
          'try{require("node:fs").writeFileSync(process.argv[1],"bad");process.exit(0)}catch{process.exit(9)}',
          outsideFile,
        ],
      ),
    );
    expect(denied.exitCode).toBe(9);
    expect(existsSync(outsideFile)).toBe(false);
  });

  it('[沙箱降级] 未确认拒绝、确认后应用层执行并写审计', async () => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-sandbox-selftest-'));
    const audits: SandboxAuditEvent[] = [];
    runner = createSandboxTaskRunner({
      hostPath: HOST_PATH,
      mode: 'app_layer',
      hostCwd: join(root, 'host'),
      idleMs: 60_000,
      onAudit: (event) => audits.push(event),
    });
    const marker = join(root, 'marker.txt');
    const request = requestOf(root, [
      '-e',
      'require("node:fs").writeFileSync(process.argv[1], "degraded")',
      marker,
    ]);

    const denied = await runner.run(request);
    expect(denied.errorCode).toBe('sandbox_unconfirmed');
    expect(denied.exitCode).toBeNull();
    expect(existsSync(marker)).toBe(false);
    expect(audits.map((item) => item.kind)).toContain('sandbox_denied');

    const allowed = await runner.run({ ...request, allowDegraded: true });
    expect(allowed.exitCode).toBe(0);
    expect(allowed.mode).toBe('app_layer');
    expect(existsSync(marker)).toBe(true);
    expect(audits.map((item) => item.kind)).toContain('sandbox_degraded');
  });
});
