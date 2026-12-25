import { sleep } from '@wbfm/shared';

export { sleep };

/** 指数退避：base * 2^attempt，叠加 ±25% 抖动，避免雪崩重试 */
export function backoffDelayMs(attempt: number, baseMs = 500): number {
  const exp = baseMs * 2 ** Math.max(0, attempt);
  const jitter = 0.75 + Math.random() * 0.5;
  return Math.round(exp * jitter);
}
