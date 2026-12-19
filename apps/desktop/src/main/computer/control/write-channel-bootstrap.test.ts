import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DATA_DIR_NAME } from '@wbfm/config';
import { INTERNAL_CONTROL_TOKEN_ENV } from '@wbfm/shared/schemas';
import {
  captureWriteChannelBootstrap,
  evaluateWriteChannelStartup,
  resolveManagedWritePolicy,
  WRITE_CHANNEL_STARTUP_ENV_KEYS,
  type WriteChannelStartupDeps,
} from './write-channel-bootstrap';

const TMP = path.join(path.resolve(os.tmpdir()), 'wbfm-bootstrap-test');
const HOME = path.join(path.resolve(os.tmpdir()), 'wbfm-bootstrap-home');
const DEPS: WriteChannelStartupDeps = { defaultApp: true, homedir: HOME, tmpdir: TMP };
const TOKEN = 't'.repeat(32);
const INTERNAL = 'i'.repeat(64);
const DATA_ROOT = path.join(TMP, 'wbfm-e2e-run1-data');
const USER_ROOT = path.join(TMP, 'wbfm-e2e-run1-user');

function fullEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    WBFM_DEV: '1',
    WBFM_E2E_WRITE_CHANNEL: '1',
    WBFM_E2E_CORE_URL: 'http://127.0.0.1:43210',
    WBFM_TOKEN: TOKEN,
    WBFM_SERVER_MANAGED: '1',
    HOSTNAME: '127.0.0.1',
    WBFM_DATA_ROOT: DATA_ROOT,
    WBFM_USER_DATA_DIR: USER_ROOT,
    [INTERNAL_CONTROL_TOKEN_ENV]: INTERNAL,
    ...overrides,
  };
}

describe('v7.10 Task 0：隔离 E2E 启动矩阵（TR-0.7）', () => {
  it('全部硬条件满足：构造 E2E boot、日志不含凭证、策略为在线 redeem 后真实写 dispatch', () => {
    const decision = evaluateWriteChannelStartup(fullEnv(), DEPS);
    expect(decision.e2eAllowed).toBe(true);
    expect(decision.reasonCode).toBe('E2E_MATRIX_SATISFIED_DISPATCH_ENABLED');
    expect(decision.boot).toEqual({ url: 'http://127.0.0.1:43210', token: TOKEN });
    expect(decision.policy).toEqual({
      state: 'dispatch_enabled',
      coreUrl: 'http://127.0.0.1:43210',
    });
    const logs = decision.logLines.join('\n');
    expect(logs).not.toContain(TOKEN);
    expect(logs).not.toContain(INTERNAL);
    expect(logs).not.toContain('43210');
  });

  it('打包托管写策略：仅普通 packaged pending + 回环托管 URL + 内部凭证才升级 dispatch_enabled', () => {
    const pending = { state: 'disabled', reasonCode: 'PACKAGED_MANAGED_WRITE_PENDING' } as const;
    expect(
      resolveManagedWritePolicy({
        defaultApp: false,
        managedCoreUrl: 'http://127.0.0.1:45678',
        internalTokenAvailable: true,
        fallback: pending,
      }),
    ).toEqual({
      state: 'dispatch_enabled',
      coreUrl: 'http://127.0.0.1:45678',
      reasonCode: 'PACKAGED_MANAGED_DISPATCH_ENABLED',
    });
    // 伪造打包 E2E env 的 forbidden 结论不被覆盖
    expect(
      resolveManagedWritePolicy({
        defaultApp: false,
        managedCoreUrl: 'http://127.0.0.1:45678',
        internalTokenAvailable: true,
        fallback: { state: 'e2e_forbidden_packaged' },
      }),
    ).toEqual({ state: 'e2e_forbidden_packaged' });
    // dev 默认/非回环 URL/缺内部凭证保持 fallback
    for (const input of [
      { defaultApp: true, managedCoreUrl: 'http://127.0.0.1:45678', internalTokenAvailable: true },
      { defaultApp: false, managedCoreUrl: 'http://192.168.1.15:45678', internalTokenAvailable: true },
      { defaultApp: false, managedCoreUrl: null, internalTokenAvailable: true },
      { defaultApp: false, managedCoreUrl: 'http://127.0.0.1:45678', internalTokenAvailable: false },
    ]) {
      expect(
        resolveManagedWritePolicy({ ...input, fallback: pending }),
        JSON.stringify(input),
      ).toEqual(pending);
    }
  });

  it('dev 默认与打包/托管默认写关闭；打包伪造 E2E env 明确拒绝 e2e_write_forbidden_packaged', () => {
    const devDefault = evaluateWriteChannelStartup({ WBFM_DEV: '1' }, DEPS);
    expect(devDefault.policy).toEqual({ state: 'disabled', reasonCode: 'DEV_WRITE_DISABLED' });
    expect(devDefault.boot).toBeNull();
    expect(devDefault.e2eAllowed).toBe(false);

    const defaultAppNoEnv = evaluateWriteChannelStartup({}, DEPS);
    expect(defaultAppNoEnv.policy).toEqual({
      state: 'disabled',
      reasonCode: 'DEV_WRITE_DISABLED',
    });

    const forged = evaluateWriteChannelStartup(
      fullEnv({ WBFM_E2E_WRITE_CHANNEL: '1' }),
      { ...DEPS, defaultApp: false },
    );
    expect(forged.policy).toEqual({ state: 'e2e_forbidden_packaged' });
    expect(forged.reasonCode).toBe('E2E_WRITE_FORBIDDEN_PACKAGED');
    expect(forged.boot).toBeNull();
    expect(forged.e2eAllowed).toBe(false);
    expect(forged.logLines.join('\n')).toContain('E2E_WRITE_FORBIDDEN_PACKAGED');

    const forgedDevOnly = evaluateWriteChannelStartup(
      { WBFM_DEV: '1' },
      { ...DEPS, defaultApp: false },
    );
    expect(forgedDevOnly.policy).toEqual({ state: 'e2e_forbidden_packaged' });

    const packagedNormal = evaluateWriteChannelStartup({}, { ...DEPS, defaultApp: false });
    expect(packagedNormal.policy).toEqual({
      state: 'disabled',
      reasonCode: 'PACKAGED_MANAGED_WRITE_PENDING',
    });
    expect(packagedNormal.boot).toBeNull();

    const e2eWithoutDevFlag = evaluateWriteChannelStartup(
      fullEnv({ WBFM_DEV: undefined }),
      DEPS,
    );
    expect(e2eWithoutDevFlag.policy).toEqual({
      state: 'disabled',
      reasonCode: 'E2E_REQUIRES_WBFM_DEV',
    });
  });

  it('非回环 HOSTNAME 或非回环 core URL 拒绝启用写（internal_listen_non_loopback）', () => {
    for (const hostname of ['192.168.1.15', 'localhost', '0.0.0.0', undefined]) {
      const decision = evaluateWriteChannelStartup(fullEnv({ HOSTNAME: hostname }), DEPS);
      expect(decision.policy, String(hostname)).toEqual({ state: 'internal_listen_non_loopback' });
      expect(decision.reasonCode).toBe('HOSTNAME_NOT_LOOPBACK');
      expect(decision.boot).toBeNull();
      expect(decision.e2eAllowed).toBe(false);
    }
    const nonLoopbackUrl = evaluateWriteChannelStartup(
      fullEnv({ WBFM_E2E_CORE_URL: 'http://192.168.1.15:43210' }),
      DEPS,
    );
    expect(nonLoopbackUrl.policy).toEqual({ state: 'internal_listen_non_loopback' });
    expect(nonLoopbackUrl.reasonCode).toBe('E2E_CORE_URL_NON_LOOPBACK');
    expect(nonLoopbackUrl.boot).toBeNull();
  });

  it('缺任一硬判据/凭证/隔离数据根：拒绝启用写且不构造 boot', () => {
    const cases: Array<[string, NodeJS.ProcessEnv]> = [
      ['MISSING_E2E_CORE_URL', fullEnv({ WBFM_E2E_CORE_URL: undefined })],
      ['MISSING_E2E_CORE_URL', fullEnv({ WBFM_E2E_CORE_URL: 'https://127.0.0.1:43210' })],
      ['MISSING_E2E_CORE_URL', fullEnv({ WBFM_E2E_CORE_URL: 'http://127.0.0.1' })],
      ['MISSING_E2E_CORE_URL', fullEnv({ WBFM_E2E_CORE_URL: 'http://127.0.0.1:43210/path' })],
      ['E2E_REQUIRES_MANAGED_CORE', fullEnv({ WBFM_SERVER_MANAGED: undefined })],
      ['MISSING_WBFM_TOKEN', fullEnv({ WBFM_TOKEN: undefined })],
      ['MISSING_WBFM_TOKEN', fullEnv({ WBFM_TOKEN: 'short' })],
      ['MISSING_WBFM_TOKEN', fullEnv({ WBFM_TOKEN: 'token with space 123456' })],
      ['MISSING_INTERNAL_TOKEN', fullEnv({ [INTERNAL_CONTROL_TOKEN_ENV]: undefined })],
      ['MISSING_INTERNAL_TOKEN', fullEnv({ [INTERNAL_CONTROL_TOKEN_ENV]: 'short-internal' })],
      ['E2E_DATA_ROOT_NOT_ISOLATED', fullEnv({ WBFM_DATA_ROOT: undefined })],
      ['E2E_USER_DATA_DIR_NOT_ISOLATED', fullEnv({ WBFM_USER_DATA_DIR: undefined })],
      ['E2E_DATA_ROOT_NOT_ISOLATED', fullEnv({ WBFM_DATA_ROOT: path.join(HOME, 'data') })],
      ['E2E_DATA_ROOTS_NOT_DISTINCT', fullEnv({ WBFM_DATA_ROOT: USER_ROOT })],
    ];
    for (const [reasonCode, env] of cases) {
      const decision = evaluateWriteChannelStartup(env, DEPS);
      expect(decision.policy, reasonCode).toEqual({
        state: 'disabled',
        reasonCode,
      });
      expect(decision.boot, reasonCode).toBeNull();
      expect(decision.e2eAllowed, reasonCode).toBe(false);
    }
  });

  it('隔离数据根不得等于产品默认数据根/主目录；capture 删除启动敏感 env 且不删内部凭证', () => {
    // 令 tmpdir 与主目录一致，验证产品默认数据根（~/.workbuddy-for-me）本身被拒绝
    const productRoot = path.join(HOME, DATA_DIR_NAME);
    const collision = evaluateWriteChannelStartup(
      fullEnv({
        WBFM_DATA_ROOT: productRoot,
        WBFM_USER_DATA_DIR: path.join(HOME, 'wbfm-e2e-user'),
      }),
      { ...DEPS, tmpdir: HOME },
    );
    expect(collision.policy).toEqual({
      state: 'disabled',
      reasonCode: 'E2E_DATA_ROOT_NOT_ISOLATED',
    });

    const env = fullEnv();
    const log = vi.fn();
    const boot = captureWriteChannelBootstrap(env, DEPS, log);
    expect(boot.e2eAllowed).toBe(true);
    expect(boot.boot?.url).toBe('http://127.0.0.1:43210');
    for (const key of WRITE_CHANNEL_STARTUP_ENV_KEYS) expect(key in env).toBe(false);
    expect(boot.clearedEnvKeys).toEqual([...WRITE_CHANNEL_STARTUP_ENV_KEYS]);
    // 非敏感/仍需使用的 env 保留；内部凭证留给 captureDesktopInternalControlToken 读取后删除
    expect(env.WBFM_DEV).toBe('1');
    expect(env.WBFM_DATA_ROOT).toBe(DATA_ROOT);
    expect(env[INTERNAL_CONTROL_TOKEN_ENV]).toBe(INTERNAL);
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
    expect(JSON.stringify(log.mock.calls)).not.toContain(INTERNAL);

    // 已清理的 env 再次捕获：不再满足 E2E，不构造 boot
    const again = captureWriteChannelBootstrap(env, DEPS, () => {});
    expect(again.e2eAllowed).toBe(false);
    expect(again.boot).toBeNull();
    expect(again.clearedEnvKeys).toEqual([]);

    // 打包伪造 env 同样删除敏感键且不构造 boot
    const forgedEnv = fullEnv();
    const forged = captureWriteChannelBootstrap(
      forgedEnv,
      { ...DEPS, defaultApp: false },
      () => {},
    );
    expect(forged.policy).toEqual({ state: 'e2e_forbidden_packaged' });
    expect(forged.boot).toBeNull();
    expect(forgedEnv.WBFM_TOKEN).toBeUndefined();
    expect(forgedEnv.WBFM_E2E_CORE_URL).toBeUndefined();
  });
});
