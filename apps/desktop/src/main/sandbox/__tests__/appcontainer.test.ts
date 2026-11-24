import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, type TestContext } from 'vitest';
import {
  deleteAppContainerProfile,
  ensureAppContainerProfile,
  launchInAppContainer,
} from '../appcontainer';
import { grantAppContainerAccess } from '../acl';

/** v5.2 M2：Windows 真机 PoC；AppContainer 不可用的环境跳过并说明 */

const PROFILE = `WBFM.Sandbox.Test.${process.pid}`;

function profileOrSkip(ctx: TestContext) {
  const profile = ensureAppContainerProfile(PROFILE, 'WorkBuddyForMe 测试沙箱');
  if (!profile) {
    ctx.skip();
    return null;
  }
  return profile;
}

function shell(script: string): string {
  return `"${process.env.ComSpec ?? 'cmd.exe'}" /c ${script}`;
}

describe.skipIf(process.platform !== 'win32')('v5.2 AppContainer 边界', () => {
  afterAll(() => {
    deleteAppContainerProfile(PROFILE);
  });

  it('创建 profile 并派生 SID 字符串', (ctx) => {
    const profile = profileOrSkip(ctx);
    if (!profile) return;
    expect(profile.sid).toMatch(/^S-1-15-2-/);
    expect(typeof profile.sidPtr).toBe('bigint');
  });

  it('授权根可写，非授权目录与系统目录被拒', (ctx) => {
    const profile = profileOrSkip(ctx);
    if (!profile) return;
    const root = mkdtempSync(join(tmpdir(), 'wbfm-ac-'));
    const inside = join(root, 'inside');
    const outside = join(root, 'outside');
    mkdirSync(inside);
    mkdirSync(outside);
    try {
      if (!grantAppContainerAccess(inside, profile.sid)) {
        ctx.skip();
        return;
      }

      const insideFile = join(inside, 'ok.txt');
      const insideResult = launchInAppContainer(profile, {
        commandLine: shell(`echo ok> "${insideFile}"`),
        cwd: inside,
      });
      expect(insideResult.error).toBeNull();
      expect(insideResult.exitCode).toBe(0);
      expect(existsSync(insideFile)).toBe(true);

      const outsideFile = join(outside, 'bad.txt');
      const outsideResult = launchInAppContainer(profile, {
        commandLine: shell(`echo bad> "${outsideFile}" 2>nul`),
        cwd: inside,
      });
      expect(outsideResult.exitCode).not.toBe(0);
      expect(existsSync(outsideFile)).toBe(false);

      const systemDir = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
      const systemFile = join(systemDir, `wbfm-sandbox-${process.pid}.txt`);
      const systemResult = launchInAppContainer(profile, {
        commandLine: shell(`echo bad> "${systemFile}" 2>nul`),
        cwd: inside,
      });
      expect(systemResult.exitCode).not.toBe(0);
      expect(existsSync(systemFile)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
