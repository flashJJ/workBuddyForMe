import { describe, expect, it } from 'vitest';
import { sanitizeSettings } from '../export';

describe('sanitizeSettings 纯函数', () => {
  it('deepSanitize 递归处理嵌套对象和数组', () => {
    const raw = {
      flat: { encrypted: true, ciphertext: 'SECRET', id: 'ok' },
      nested: { a: { encrypted: true, ciphertext: 'NESTED' } },
      arr: [{ encrypted: true, ciphertext: 'ARR_SEC' }, 'plain'],
    };
    const out = sanitizeSettings(raw) as {
      flat: { ciphertext: string; id: string };
      nested: { a: { ciphertext: string } };
      arr: [{ ciphertext: string }, string];
    };
    expect(out.flat.ciphertext).toBe('[REDACTED]');
    expect(out.flat.id).toBe('ok');
    expect(out.nested.a.ciphertext).toBe('[REDACTED]');
    expect(out.arr[0].ciphertext).toBe('[REDACTED]');
    expect(out.arr[1]).toBe('plain');
  });

  it('无 encrypted 字段的值原样保留', () => {
    const raw = { normal: { foo: 1 }, arr: [1, 2, 3] };
    expect(sanitizeSettings(raw)).toEqual(raw);
  });

  it('v7.70：搜索/云端语音凭据键的密文字符串也脱敏（此前仅认 encrypted/ciphertext 结构）', () => {
    const out = sanitizeSettings({
      'search-credentials': { brave: 'enc:aaa', tavily: 'enc:bbb' },
      'voice-cloud-credentials': { secretId: 'enc:id', secretKey: 'enc:key', region: 'ap-guangzhou' },
      appearance: { foo: 1 },
    }) as Record<string, unknown>;
    expect(out['search-credentials']).toEqual({ brave: '[REDACTED]', tavily: '[REDACTED]' });
    expect(out['voice-cloud-credentials']).toEqual({
      secretId: '[REDACTED]',
      secretKey: '[REDACTED]',
      region: 'ap-guangzhou',
    });
    expect(out.appearance).toEqual({ foo: 1 });
  });

  it('SEC-07：ops-mcp 令牌随备份脱敏，allowedClients 保留可读', () => {
    const out = sanitizeSettings({
      'ops-mcp': { token: 'ops-plain-secret', allowedClients: ['obs', 'ide'] },
    }) as Record<string, unknown>;
    expect(out['ops-mcp']).toEqual({
      token: '[REDACTED]',
      allowedClients: ['obs', 'ide'],
    });
  });
});
