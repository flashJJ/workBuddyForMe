import { describe, expect, it } from 'vitest';
import { INTERNAL_CONTROL_TOKEN_ENV } from '@wbfm/shared/schemas';
import {
  captureDesktopInternalControlToken,
  getDesktopInternalControlToken,
} from './internal-token';

describe('desktop 内部核销凭证捕获（v7.10 R1-2）', () => {
  it('env 注入合法凭证时读取并立即从 env 删除', () => {
    const token = 'a'.repeat(64);
    const env: NodeJS.ProcessEnv = { [INTERNAL_CONTROL_TOKEN_ENV]: token };
    expect(captureDesktopInternalControlToken(env)).toBe(token);
    expect(env[INTERNAL_CONTROL_TOKEN_ENV]).toBeUndefined();
    expect(getDesktopInternalControlToken()).toBe(token);
  });

  it('缺省或过短 env 时每进程生成 32 字节 hex 并删除 env', () => {
    const generated = captureDesktopInternalControlToken({});
    expect(generated).toMatch(/^[0-9a-f]{64}$/);
    const short: NodeJS.ProcessEnv = { [INTERNAL_CONTROL_TOKEN_ENV]: 'short' };
    const replaced = captureDesktopInternalControlToken(short);
    expect(replaced).toMatch(/^[0-9a-f]{64}$/);
    expect(replaced).not.toBe('short');
    expect(short[INTERNAL_CONTROL_TOKEN_ENV]).toBeUndefined();
    expect(replaced).not.toBe(generated);
  });

  it('默认读取 process.env 时同样删除该键', () => {
    const token = 'b'.repeat(64);
    process.env[INTERNAL_CONTROL_TOKEN_ENV] = token;
    try {
      expect(captureDesktopInternalControlToken()).toBe(token);
      expect(process.env[INTERNAL_CONTROL_TOKEN_ENV]).toBeUndefined();
    } finally {
      delete process.env[INTERNAL_CONTROL_TOKEN_ENV];
    }
  });
});
