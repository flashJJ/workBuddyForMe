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
});
