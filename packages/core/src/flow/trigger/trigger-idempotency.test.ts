import { describe, expect, it } from 'vitest';
import { createTriggerIdempotency } from './trigger-idempotency';

describe('v7.70 REL-07：触发器幂等桶回收', () => {
  it('remember/hit 生效，forget 后释放整个触发器桶', () => {
    const now = 1_000;
    const idempotency = createTriggerIdempotency(() => new Date(now));
    idempotency.remember('t1', 'k1');
    idempotency.remember('t2', 'k2');
    expect(idempotency.size()).toEqual({ buckets: 2, entries: 2 });
    expect(idempotency.hit('t1', 'k1')).toBe(true);

    idempotency.forget('t1');
    expect(idempotency.size()).toEqual({ buckets: 1, entries: 1 });
    expect(idempotency.hit('t1', 'k1')).toBe(false);
    expect(idempotency.hit('t2', 'k2')).toBe(true);
  });
});
