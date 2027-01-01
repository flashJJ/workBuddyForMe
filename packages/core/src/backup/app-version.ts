import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 读根 package.json 的 version 字段（备份 manifest / 分享水印需要）。
 *
 * 运行形态多样，模块文件位置不固定：
 * - vitest 源文件：packages/core/src/<module>/app-version.ts
 * - tsup 单文件 bundle：packages/core/dist/index.*
 * - Next 打包（dev/start）：模块可能被打进 apps/web/.next/server/… 深层目录
 * 因此从模块目录逐级向上查找 name === 'workbuddy-for-me' 的 package.json，
 * 最多向上 10 层；中途遇到的 apps/* 私有包不作为根版本。
 * 模块路径不可靠时（Next dev/Turbopack 的虚拟 chunk 路径）再依次退回 cwd 向上查找、
 * NEXT_PUBLIC_APP_VERSION / APP_VERSION / npm_package_version，最后才是 unknown。
 */
let cached: string | null = null;
const ROOT_PACKAGE_NAME = 'workbuddy-for-me';
const MAX_WALK_DEPTH = 10;

function getModuleDir(): string {
  // typeof 对未声明标识符不抛 ReferenceError（ESM 下 __dirname 不存在）
  const cjsDir = typeof __dirname !== 'undefined' ? __dirname : null;
  if (cjsDir) return cjsDir;
  return path.dirname(fileURLToPath(import.meta.url));
}

function walkUpForRootVersion(startDir: string): string | null {
  let dir = startDir;
  for (let depth = 0; depth < MAX_WALK_DEPTH; depth += 1) {
    const pkgPath = path.join(dir, 'package.json');
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
        name?: string;
        version?: string;
      };
      if (pkg.name === ROOT_PACKAGE_NAME && pkg.version) return pkg.version;
    } catch {
      // 当前层没有 package.json（或不可读），继续向上
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

export interface AppVersionSources {
  /** 当前模块所在目录（Next/Turbopack 虚拟 chunk 下可能不在仓库内） */
  moduleDir: string | null;
  /** 进程工作目录（next dev/start 为 apps/web） */
  cwd: string | null;
  env: Record<string, string | undefined>;
}

/**
 * 纯函数（可单测）：按「模块目录向上 → cwd 向上 → 构建/运行期环境变量」解析应用版本。
 * 1) 从模块目录向上找：vitest 源码 / tsup bundle / Next 打包产物（.next/server/...）；
 * 2) Next dev/Turbopack 的 server chunk 路径可能不在仓库目录层级内（E2E 实测导出水印变成
 *    vunknown）：退回从 cwd 向上找（next dev/start 的 cwd 为 apps/web）；
 * 3) 构建/运行期注入：next.config.mjs 内联 NEXT_PUBLIC_APP_VERSION；桌面壳注入 APP_VERSION。
 */
export function resolveAppVersion({ moduleDir, cwd, env }: AppVersionSources): string {
  if (moduleDir) {
    const fromModule = walkUpForRootVersion(moduleDir);
    if (fromModule) return fromModule;
  }
  if (cwd) {
    const fromCwd = walkUpForRootVersion(cwd);
    if (fromCwd) return fromCwd;
  }
  return env.APP_VERSION || env.NEXT_PUBLIC_APP_VERSION || env.npm_package_version || 'unknown';
}

export function getAppVersion(): string {
  if (cached !== null) return cached;
  let moduleDir: string | null = null;
  let cwd: string | null = null;
  try {
    moduleDir = getModuleDir();
  } catch {
    // 非 file: 模块 URL 等异常形态：继续走 cwd/env 兜底
  }
  try {
    cwd = process.cwd();
  } catch {
    // cwd 不可用（权限/已删除）时继续走环境变量兜底
  }
  const resolved = resolveAppVersion({ moduleDir, cwd, env: process.env });
  // 找不到版本时不要永久缓存 unknown：同一进程后续可能已有正确的 cwd/env。
  if (resolved !== 'unknown') cached = resolved;
  return resolved;
}
