import { describe, expect, it } from 'vitest';
import {
  assertManagedToken,
  getEnvFlag,
  isEnvFlagOn,
  readDataRootEnv,
  readEnv,
  readMcpToken,
} from './env';

describe('readEnv', () => {
  it('缺省值：开发模式、回环地址、非托管', () => {
    const env = readEnv({});
    expect(env).toMatchObject({
      nodeEnv: 'development',
      isProduction: false,
      isManagedServer: false,
      hostname: '127.0.0.1',
    });
    expect(env.port).toBeUndefined();
    expect(env.token).toBeUndefined();
  });

  it('解析生产/托管/端口/令牌', () => {
    const env = readEnv({
      NODE_ENV: 'production',
      WBFM_SERVER_MANAGED: '1',
      WBFM_TOKEN: 'secret',
      PORT: '45123',
      HOSTNAME: '127.0.0.1',
    });
    expect(env.isProduction).toBe(true);
    expect(env.isManagedServer).toBe(true);
    expect(env.token).toBe('secret');
    expect(env.port).toBe(45123);
  });

  it('非法端口返回 undefined', () => {
    expect(readEnv({ PORT: 'abc' }).port).toBeUndefined();
    expect(readEnv({ PORT: '0' }).port).toBeUndefined();
  });

  it('托管但缺少令牌时 assertManagedToken 抛错', () => {
    expect(() => assertManagedToken(readEnv({ WBFM_SERVER_MANAGED: '1' }))).toThrow(
      /WBFM_TOKEN/,
    );
  });

  it('非托管返回空令牌串', () => {
    expect(assertManagedToken(readEnv({}))).toBe('');
  });
});

describe('getEnvFlag / isEnvFlagOn（v7.70 ARC-08）', () => {
  it('未设置或空串返回 undefined，非空值原样返回（路径不做 trim）', () => {
    expect(getEnvFlag('mockAi', {})).toBeUndefined();
    expect(getEnvFlag('mockAi', { WBFM_MOCK_AI: '' })).toBeUndefined();
    expect(getEnvFlag('mockScenario', { WBFM_MOCK_SCENARIO: ' /tmp/s.json ' })).toBe(' /tmp/s.json ');
  });

  it('isEnvFlagOn 仅严格等于 1 为真，其余值保持关闭', () => {
    expect(isEnvFlagOn('mockAi', { WBFM_MOCK_AI: '1' })).toBe(true);
    expect(isEnvFlagOn('mockAi', { WBFM_MOCK_AI: 'true' })).toBe(false);
    expect(isEnvFlagOn('mockAi', { WBFM_MOCK_AI: '' })).toBe(false);
    expect(isEnvFlagOn('mockAi', {})).toBe(false);
  });
});

describe('readDataRootEnv / readMcpToken（v7.70 ARC-08）', () => {
  it('未设置或空串返回 undefined，非空值原样返回（调用方决定是否 trim）', () => {
    expect(readDataRootEnv({})).toBeUndefined();
    expect(readDataRootEnv({ WBFM_DATA_ROOT: '' })).toBeUndefined();
    expect(readDataRootEnv({ WBFM_DATA_ROOT: 'D:/wbfm-data' })).toBe('D:/wbfm-data');
    expect(readMcpToken({})).toBeUndefined();
    expect(readMcpToken({ WBFM_MCP_TOKEN: '' })).toBeUndefined();
    expect(readMcpToken({ WBFM_MCP_TOKEN: ' tok ' })).toBe(' tok ');
  });
});
