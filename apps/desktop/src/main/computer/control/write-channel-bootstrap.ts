import path from 'node:path';
import os from 'node:os';
import { DATA_DIR_NAME } from '@wbfm/config';
import {
  INTERNAL_CONTROL_TOKEN_ENV,
  INTERNAL_CONTROL_TOKEN_MIN_LENGTH,
} from '@wbfm/shared/schemas';
import type { WindowBootInfo } from '../../window';
import type { DesktopWriteChannelPolicy } from './write-guard';

/** v7.10 Task 0（TR-0.7）：启动即从 desktop main env 删除的 E2E/凭证键（内部凭证由捕获器单独删除） */
export const WRITE_CHANNEL_STARTUP_ENV_KEYS = [
  'WBFM_TOKEN',
  'WBFM_E2E_CORE_URL',
  'WBFM_E2E_WRITE_CHANNEL',
] as const;

export interface WriteChannelStartupDeps {
  /** Electron process.defaultApp；打包 exe 为 false/undefined，是 E2E 放行的硬闸门 */
  defaultApp: boolean;
  homedir?: string;
  tmpdir?: string;
  /** 额外禁止复用的产品数据根（默认含 ~/DATA_DIR_NAME） */
  productDataRoots?: readonly string[];
}

export interface WriteChannelStartupDecision {
  policy: DesktopWriteChannelPolicy;
  /** 仅隔离 E2E 全部硬条件满足时构造；缺任一条件恒为 null */
  boot: WindowBootInfo | null;
  e2eAllowed: boolean;
  reasonCode: string;
  /** 脱敏启动日志（不含 token / env 密文） */
  logLines: string[];
}

export interface WriteChannelBootstrap extends WriteChannelStartupDecision {
  clearedEnvKeys: string[];
}

function envText(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  return typeof value === 'string' ? value.trim() : '';
}

function isLoopbackHost(value: string): boolean {
  return value === '127.0.0.1';
}

function parseE2eCoreUrl(raw: string): { ok: true; url: string } | { ok: false; nonLoopback: boolean } {
  if (!raw) return { ok: false, nonLoopback: false };
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:') return { ok: false, nonLoopback: false };
    if (!isLoopbackHost(parsed.hostname)) return { ok: false, nonLoopback: true };
    if (!parsed.port) return { ok: false, nonLoopback: false };
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      return { ok: false, nonLoopback: false };
    }
    if (parsed.pathname !== '/' && parsed.pathname !== '') {
      return { ok: false, nonLoopback: false };
    }
    return { ok: true, url: parsed.origin };
  } catch {
    return { ok: false, nonLoopback: false };
  }
}

function normalizeForCompare(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** 数据根必须位于本次 tmpdir 之下且不等于 tmpdir 本身/主目录/产品数据根 */
function isIsolatedTmpDir(
  raw: string,
  tmpDir: string,
  forbiddenRoots: readonly string[],
): boolean {
  if (!raw || !path.isAbsolute(raw)) return false;
  const resolved = path.resolve(raw);
  const rel = path.relative(path.resolve(tmpDir), resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  const normalized = normalizeForCompare(resolved);
  return !forbiddenRoots.some((forbidden) => normalizeForCompare(forbidden) === normalized);
}

function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function hasUsableToken(env: NodeJS.ProcessEnv, key: string): boolean {
  const raw = env[key];
  return typeof raw === 'string' && raw.length >= 16 && !/\s/.test(raw) && !hasControlChar(raw);
}

/**
 * 纯函数启动矩阵（TR-0.7）：不修改 env、不发起网络/文件操作，便于全矩阵单测。
 * 仅评估启动条件 + 默认拒绝/打包伪造拒绝/非回环拒绝；满足硬条件后构造 boot 信息，
 * 由 Task 4 在线 redeem 预检与有效票据写路由承接真实 dispatch（本函数不直接开放写）。
 */
export function evaluateWriteChannelStartup(
  env: NodeJS.ProcessEnv,
  deps: WriteChannelStartupDeps,
): WriteChannelStartupDecision {
  const home = deps.homedir ?? os.homedir();
  const tmp = deps.tmpdir ?? os.tmpdir();
  const forbiddenRoots = [home, path.join(home, DATA_DIR_NAME), ...(deps.productDataRoots ?? [])];
  const devFlag = envText(env, 'WBFM_DEV') === '1';
  const e2eRequested = envText(env, 'WBFM_E2E_WRITE_CHANNEL') === '1';
  const defaultApp = deps.defaultApp === true;

  const disabled = (reasonCode: string, detail: string): WriteChannelStartupDecision => ({
    policy: { state: 'disabled', reasonCode },
    boot: null,
    e2eAllowed: false,
    reasonCode,
    logLines: [`[wbfm] write channel disabled: ${reasonCode} (${detail})`],
  });

  // 1) 打包 exe 伪造 E2E env：defaultApp 硬闸门不满足，明确记 e2e_write_forbidden_packaged
  if (!defaultApp && (devFlag || e2eRequested)) {
    const reasonCode = 'E2E_WRITE_FORBIDDEN_PACKAGED';
    return {
      policy: { state: 'e2e_forbidden_packaged' },
      boot: null,
      e2eAllowed: false,
      reasonCode,
      logLines: [`[wbfm] write channel forbidden: ${reasonCode} (packaged shell)`],
    };
  }

  // 2) 正常打包/托管链路：capture 阶段尚无托管 URL，先 pending；托管启动后经 resolveManagedWritePolicy 启用
  if (!defaultApp) {
    return disabled('PACKAGED_MANAGED_WRITE_PENDING', 'packaged managed, awaiting managed core url');
  }

  // 3) 开发壳默认（WBFM_DEV=1/defaultApp 但未显式要求隔离 E2E 写引导）
  if (!e2eRequested) {
    return disabled('DEV_WRITE_DISABLED', 'dev default write disabled');
  }
  if (!devFlag) {
    return disabled('E2E_REQUIRES_WBFM_DEV', 'missing WBFM_DEV=1');
  }

  // 4) 隔离 E2E 硬条件：监听回环（HOSTNAME 与 core URL 均必须是 127.0.0.1）
  const hostname = envText(env, 'HOSTNAME');
  if (!isLoopbackHost(hostname)) {
    const reasonCode = 'HOSTNAME_NOT_LOOPBACK';
    return {
      policy: { state: 'internal_listen_non_loopback' },
      boot: null,
      e2eAllowed: false,
      reasonCode,
      logLines: [`[wbfm] write channel rejected: ${reasonCode} (missing/non-loopback HOSTNAME)`],
    };
  }
  const coreUrl = parseE2eCoreUrl(envText(env, 'WBFM_E2E_CORE_URL'));
  if (!coreUrl.ok) {
    if (coreUrl.nonLoopback) {
      const reasonCode = 'E2E_CORE_URL_NON_LOOPBACK';
      return {
        policy: { state: 'internal_listen_non_loopback' },
        boot: null,
        e2eAllowed: false,
        reasonCode,
        logLines: [`[wbfm] write channel rejected: ${reasonCode} (non-loopback core URL)`],
      };
    }
    return disabled('MISSING_E2E_CORE_URL', 'missing/invalid loopback WBFM_E2E_CORE_URL');
  }
  if (envText(env, 'WBFM_SERVER_MANAGED') !== '1') {
    return disabled('E2E_REQUIRES_MANAGED_CORE', 'missing WBFM_SERVER_MANAGED=1');
  }
  if (!hasUsableToken(env, 'WBFM_TOKEN')) {
    return disabled('MISSING_WBFM_TOKEN', 'missing/weak WBFM_TOKEN');
  }
  const internalToken = env[INTERNAL_CONTROL_TOKEN_ENV];
  if (typeof internalToken !== 'string' || internalToken.length < INTERNAL_CONTROL_TOKEN_MIN_LENGTH) {
    return disabled('MISSING_INTERNAL_TOKEN', 'missing/short internal control token');
  }

  // 5) 数据根隔离：WBFM_DATA_ROOT 与 WBFM_USER_DATA_DIR 均在 tmpdir 下且互不相同
  const dataRoot = envText(env, 'WBFM_DATA_ROOT');
  const userDataRoot = envText(env, 'WBFM_USER_DATA_DIR');
  if (dataRoot && userDataRoot && normalizeForCompare(dataRoot) === normalizeForCompare(userDataRoot)) {
    return disabled('E2E_DATA_ROOTS_NOT_DISTINCT', 'data root equals user data dir');
  }
  if (!isIsolatedTmpDir(dataRoot, tmp, forbiddenRoots)) {
    return disabled('E2E_DATA_ROOT_NOT_ISOLATED', 'WBFM_DATA_ROOT not under tmpdir');
  }
  if (!isIsolatedTmpDir(userDataRoot, tmp, forbiddenRoots)) {
    return disabled('E2E_USER_DATA_DIR_NOT_ISOLATED', 'WBFM_USER_DATA_DIR not under tmpdir');
  }

  // 6) 全部硬条件满足：构造 boot 信息并允许在线 redeem 后真实写 dispatch（v7.10 Task 4）
  const token = env.WBFM_TOKEN as string;
  return {
    policy: { state: 'dispatch_enabled', coreUrl: coreUrl.url },
    boot: { url: coreUrl.url, token },
    e2eAllowed: true,
    reasonCode: 'E2E_MATRIX_SATISFIED_DISPATCH_ENABLED',
    logLines: [
      `[wbfm] write channel matrix: ${'E2E_MATRIX_SATISFIED_DISPATCH_ENABLED'} (boot constructed; online redeem dispatch enabled)`,
    ],
  };
}

/**
 * v7.10 Task 4：打包/托管可信链路写策略解析（仅在托管服务已启动且回环 + 内部凭证可用时启用）。
 * 仅当启动矩阵结论仍是普通打包 pending（未伪造 E2E env）才升级；伪造 env 的 forbidden 结论不被覆盖。
 */
export function resolveManagedWritePolicy(input: {
  defaultApp: boolean;
  managedCoreUrl: string | null;
  internalTokenAvailable: boolean;
  fallback: DesktopWriteChannelPolicy;
}): DesktopWriteChannelPolicy {
  if (
    input.defaultApp ||
    !input.managedCoreUrl ||
    !input.internalTokenAvailable ||
    input.fallback.state !== 'disabled' ||
    input.fallback.reasonCode !== 'PACKAGED_MANAGED_WRITE_PENDING'
  ) {
    return input.fallback;
  }
  const parsed = parseE2eCoreUrl(input.managedCoreUrl);
  if (!parsed.ok) return input.fallback;
  return {
    state: 'dispatch_enabled',
    coreUrl: parsed.url,
    reasonCode: 'PACKAGED_MANAGED_DISPATCH_ENABLED',
  };
}

/**
 * 启动捕获：先评估再立即删除 desktop main env 中的 E2E 凭证键；内部凭证由
 * captureDesktopInternalControlToken 统一读取后删除（两处都不得进入 fork 子进程环境）。
 */
export function captureWriteChannelBootstrap(
  env: NodeJS.ProcessEnv,
  deps: WriteChannelStartupDeps,
  log: (line: string) => void = (line) => console.error(line),
): WriteChannelBootstrap {
  const decision = evaluateWriteChannelStartup(env, deps);
  const clearedEnvKeys: string[] = [];
  for (const key of WRITE_CHANNEL_STARTUP_ENV_KEYS) {
    if (key in env) {
      delete env[key];
      clearedEnvKeys.push(key);
    }
  }
  for (const line of decision.logLines) log(line);
  return { ...decision, clearedEnvKeys };
}
