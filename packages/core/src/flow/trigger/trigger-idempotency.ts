import { IDEMPOTENCY_MAX, IDEMPOTENCY_TTL_MS } from './trigger-service-helpers';

/** 每触发器一份幂等桶：key → 过期时间（从 trigger-service.ts 拆出守行数门禁） */
export function createTriggerIdempotency(now: () => Date) {
  const buckets = new Map<string, Map<string, number>>();

  function hit(triggerId: string, key?: string): boolean {
    if (!key) return false;
    const bucket = buckets.get(triggerId);
    if (!bucket) return false;
    const expires = bucket.get(key);
    if (expires === undefined) return false;
    if (expires <= now().getTime()) {
      bucket.delete(key);
      return false;
    }
    return true;
  }

  function remember(triggerId: string, key?: string): void {
    if (!key) return;
    let bucket = buckets.get(triggerId);
    if (!bucket) {
      bucket = new Map();
      buckets.set(triggerId, bucket);
    }
    bucket.set(key, now().getTime() + IDEMPOTENCY_TTL_MS);
    while (bucket.size > IDEMPOTENCY_MAX) {
      const oldest = bucket.keys().next().value;
      if (oldest === undefined) break;
      bucket.delete(oldest);
    }
  }

  /** v7.70 REL-07：触发器删除/禁用/轮换 Secret 后释放整个桶，避免长期增删残留。 */
  function forget(triggerId: string): void {
    buckets.delete(triggerId);
  }

  /** 仅测试/诊断：当前桶数与条目数 */
  function size(): { buckets: number; entries: number } {
    let entries = 0;
    for (const bucket of buckets.values()) entries += bucket.size;
    return { buckets: buckets.size, entries };
  }

  return { hit, remember, forget, size };
}
