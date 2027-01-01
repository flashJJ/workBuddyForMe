import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveAppVersion } from '../../app-version';

const created: string[] = [];

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeRepo(version: string): string {
  const root = mkdtempSync(join(tmpdir(), 'wbfm-app-version-'));
  created.push(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'workbuddy-for-me', version }));
  return root;
}

function makeOutsideDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wbfm-app-version-outside-'));
  created.push(dir);
  return dir;
}

describe('resolveAppVersion', () => {
  it('从模块目录向上找到仓库根 package.json（vitest/打包产物常规路径）', () => {
    const root = makeRepo('9.9.9');
    const moduleDir = join(root, 'apps', 'web', '.next', 'server', 'app', 'api');
    mkdirSync(moduleDir, { recursive: true });
    expect(resolveAppVersion({ moduleDir, cwd: null, env: {} })).toBe('9.9.9');
  });

  it('模块路径不在仓库内时从 cwd 向上兜底（Turbopack 虚拟 chunk → 导出水印 vunknown 的回归）', () => {
    const root = makeRepo('7.70.1');
    const moduleDir = makeOutsideDir();
    expect(resolveAppVersion({ moduleDir, cwd: join(root, 'apps', 'web'), env: {} })).toBe('7.70.1');
  });

  it('模块与 cwd 都不可用时退回构建/运行期环境变量（APP_VERSION 优先）', () => {
    const moduleDir = makeOutsideDir();
    expect(
      resolveAppVersion({ moduleDir, cwd: moduleDir, env: { NEXT_PUBLIC_APP_VERSION: '7.70.1' } }),
    ).toBe('7.70.1');
    expect(
      resolveAppVersion({
        moduleDir,
        cwd: null,
        env: { APP_VERSION: '8.1.0', NEXT_PUBLIC_APP_VERSION: '7.70.1' },
      }),
    ).toBe('8.1.0');
    expect(
      resolveAppVersion({ moduleDir: null, cwd: null, env: { npm_package_version: '7.70.2' } }),
    ).toBe('7.70.2');
  });

  it('全部缺失时返回 unknown 而不是抛错', () => {
    const moduleDir = makeOutsideDir();
    expect(resolveAppVersion({ moduleDir, cwd: null, env: {} })).toBe('unknown');
  });
});
