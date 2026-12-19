import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { AgentPolicy } from '@wbfm/shared/schemas';
import {
  DEFAULT_SENSITIVE_PATH_NAMES,
  isPathInside,
  isSensitivePath,
} from '../workspace';

/**
 * v7.10 Task 1：桌面参数策略的路径判定纯函数（允许同步 realpath 解析以覆盖符号链接）。
 * 复用工作区 realpath、allowedRoots/deniedRoots、敏感目录与现有 agent policy 语义；
 * 前缀相似路径用 isPathInside 的分隔符边界拒绝（如 D:\DocsSecret 不属于 D:\Docs）。
 */

export type DesktopPathReasonCode =
  | 'PATH_REQUIRED'
  | 'INVALID_PATH'
  | 'INVALID_ARGS'
  | 'WORKSPACE_REQUIRED'
  | 'WORKSPACE_ESCAPE'
  | 'SENSITIVE_PATH'
  | 'PATH_DENIED'
  | 'PATH_NOT_ALLOWED';

export interface DesktopPathFailure {
  decision: 'deny';
  reasonCode: DesktopPathReasonCode;
  layer: 'path';
  matchedRule?: string;
}

export type DesktopPathResult =
  | { ok: true; paths: string[] }
  | { ok: false; failure: DesktopPathFailure };

export type PathExtractionResult =
  | { ok: true; rawPaths: string[] }
  | { ok: false; failure: DesktopPathFailure };

export interface DesktopPathPolicyOptions {
  policy: AgentPolicy;
  workspacePath?: string | null;
  platform?: NodeJS.Platform;
  requirePaths?: boolean;
}

function fail(
  reasonCode: DesktopPathReasonCode,
  matchedRule?: string,
): { ok: false; failure: DesktopPathFailure } {
  return {
    ok: false,
    failure: { decision: 'deny', reasonCode, layer: 'path', ...(matchedRule ? { matchedRule } : {}) },
  };
}

export function pathApiFor(
  platform: NodeJS.Platform,
): typeof path.posix | typeof path.win32 {
  return platform === 'win32' ? path.win32 : path.posix;
}

/** 逐级回溯到最近存在祖先做 realpath，再拼回不存在尾部（覆盖符号链接目录下的新文件）。 */
export function realpathWithFallback(
  absolutePath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const api = pathApiFor(platform);
  const resolved = api.resolve(absolutePath);
  let current = resolved;
  const tail: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(current);
      return tail.length === 0 ? real : api.resolve(real, ...tail.reverse());
    } catch {
      const parent = api.dirname(current);
      if (parent === current) return resolved;
      tail.push(api.basename(current));
      current = parent;
    }
  }
}

function resolveWorkspaceReal(
  workspacePath: string | null | undefined,
  platform: NodeJS.Platform,
): string | null {
  if (typeof workspacePath !== 'string') return null;
  const trimmed = workspacePath.trim();
  if (!trimmed) return null;
  const api = pathApiFor(platform);
  if (!api.isAbsolute(trimmed)) return null;
  return realpathWithFallback(api.resolve(trimmed), platform);
}

function matchSensitiveName(target: string, names: readonly string[]): string | null {
  const normalized = target.replace(/\\/g, '/').toLowerCase();
  for (const rawName of names) {
    const name = rawName.trim().replace(/\\/g, '/').toLowerCase();
    if (!name) continue;
    if (
      normalized === name ||
      normalized.endsWith(`/${name}`) ||
      normalized.includes(`/${name}/`)
    ) {
      return rawName;
    }
  }
  return null;
}

function isSensitiveTarget(target: string, sensitiveNames: readonly string[]): boolean {
  if (isSensitivePath(target)) return true;
  return matchSensitiveName(target, sensitiveNames) !== null;
}

/** 从字段白名单提取路径字符串；类型不符一律 INVALID_ARGS（不静默忽略）。 */
export function extractPathStrings(
  args: Record<string, unknown>,
  keys: readonly string[],
): PathExtractionResult {
  const rawPaths: string[] = [];
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(args, key)) continue;
    const value = args[key];
    if (value === undefined) continue;
    if (typeof value === 'string') {
      rawPaths.push(value);
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item !== 'string') return fail('INVALID_ARGS', `path-field:${key}`);
        rawPaths.push(item);
      }
      continue;
    }
    return fail('INVALID_ARGS', `path-field:${key}`);
  }
  return { ok: true, rawPaths };
}

/**
 * 校验并归一化全部路径操作数：
 * 敏感目录 → deniedRoots → allowedRoots → 工作区 realpath 包含；任何一步失败返回 deny。
 */
export function evaluateDesktopPathPolicy(
  rawPaths: readonly string[],
  options: DesktopPathPolicyOptions,
): DesktopPathResult {
  if (rawPaths.length === 0) {
    return options.requirePaths ? fail('PATH_REQUIRED') : { ok: true, paths: [] };
  }
  const platform = options.platform ?? process.platform;
  const api = pathApiFor(platform);
  const workspaceReal = resolveWorkspaceReal(options.workspacePath, platform);
  if (workspaceReal === null) return fail('WORKSPACE_REQUIRED');

  const sensitiveNames = [
    ...DEFAULT_SENSITIVE_PATH_NAMES,
    ...options.policy.paths.sensitiveNames,
  ];
  const deniedRoots = options.policy.paths.deniedRoots.map((rule) => ({
    rule,
    real: realpathWithFallback(api.resolve(rule), platform),
  }));
  const allowedRoots = options.policy.paths.allowedRoots.map((rule) =>
    realpathWithFallback(api.resolve(rule), platform),
  );

  const resolvedPaths: string[] = [];
  for (const rawPath of rawPaths) {
    if (typeof rawPath !== 'string') return fail('INVALID_ARGS');
    if (
      rawPath.length === 0 ||
      rawPath.includes('\0') ||
      rawPath.trim() !== rawPath ||
      /^[A-Za-z]:(?![\\/])/.test(rawPath)
    ) {
      return fail('INVALID_PATH');
    }
    const isAbsolute = api.isAbsolute(rawPath);
    const candidate = isAbsolute
      ? api.resolve(rawPath)
      : api.resolve(workspaceReal, rawPath);
    if (!api.isAbsolute(candidate)) return fail('INVALID_PATH');
    const real = realpathWithFallback(candidate, platform);

    if (isSensitiveTarget(candidate, sensitiveNames) || isSensitiveTarget(real, sensitiveNames)) {
      return fail('SENSITIVE_PATH', 'sensitive-path');
    }
    for (const denied of deniedRoots) {
      if (
        isPathInside(denied.real, real, platform) ||
        isPathInside(api.resolve(denied.rule), candidate, platform)
      ) {
        return fail('PATH_DENIED', `path:${denied.rule}`);
      }
    }
    if (
      allowedRoots.length > 0 &&
      !allowedRoots.some((root) => isPathInside(root, real, platform))
    ) {
      return fail('PATH_NOT_ALLOWED');
    }
    if (!isPathInside(workspaceReal, real, platform)) {
      return fail('WORKSPACE_ESCAPE');
    }
    resolvedPaths.push(real);
  }
  return { ok: true, paths: resolvedPaths };
}
