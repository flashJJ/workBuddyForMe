import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, type TestContext } from 'vitest';
import { setLowIntegrity } from '../acl';
import { ensureLowIntegrityToken, launchWithLowIntegrity, releaseLowIntegrityToken } from '../low-integrity';

/** v5.2 M2：Low 完整性降级路径（受限令牌 + S-1-16-4096） */

const LOW_SID = Buffer.from('S-1-16-4096');

/** 完整性标签依赖 NTFS 与 WRITE_OWNER：枚举可用目录，全部失败则跳过 */
function prepareLowRoot(): string | null {
  const localTemp = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Temp') : '';
  const bases = [...new Set([localTemp, process.env.TEMP ?? '', process.env.TMP ?? ''])]
    .filter((base) => Boolean(base) && existsSync(base));
  for (const base of bases) {
    const root = mkdtempSync(join(base, 'wbfm-li-'));
    mkdirSync(join(root, 'low'));
    mkdirSync(join(root, 'medium'));
    if (setLowIntegrity(join(root, 'low'))) return root;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // 清理失败不阻断下一个候选目录
    }
  }
  return null;
}

function shell(script: string): string {
  return `"${process.env.ComSpec ?? 'cmd.exe'}" /c ${script}`;
}

describe.skipIf(process.platform !== 'win32')('v5.2 Low 完整性降级', () => {
  afterAll(() => {
    releaseLowIntegrityToken();
  });

  it('低 IL 进程带 Low 标签，只能写低完整性目录', (ctx: TestContext) => {
    if (!ensureLowIntegrityToken()) {
      ctx.skip();
      return;
    }
    const root = prepareLowRoot();
    if (!root) {
      ctx.skip();
      return;
    }
    const lowDir = join(root, 'low');
    const mediumDir = join(root, 'medium');
    try {
      const report = join(lowDir, 'whoami.txt');
      const allowed = launchWithLowIntegrity({
        commandLine: shell(`whoami /groups > "${report}"`),
        cwd: lowDir,
        timeoutMs: 20_000,
      });
      expect(allowed.error).toBeNull();
      expect(allowed.exitCode).toBe(0);
      expect(readFileSync(report).includes(LOW_SID)).toBe(true);

      const deniedFile = join(mediumDir, 'bad.txt');
      const denied = launchWithLowIntegrity({
        commandLine: shell(`echo hi> "${deniedFile}" 2>nul`),
        cwd: mediumDir,
        timeoutMs: 20_000,
      });
      expect(denied.exitCode).not.toBe(0);
      expect(existsSync(deniedFile)).toBe(false);
    } finally {
      try {
        rmSync(root, { recursive: true, force: true });
      } catch {
        // 低 IL 子进程句柄延迟回收，留给系统清理
      }
    }
  });
});
