const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 10_000;
const HIDDEN_RETRY_MIN_MS = 10_000;

/** failures 从 1 开始；jitter 0.8–1.2，最终等待不超过 10s。 */
export function nextSseRetryDelay(failures: number, random: () => number = Math.random): number {
  const exponential = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, failures - 1));
  return Math.min(RETRY_MAX_MS, Math.round(exponential * (0.8 + random() * 0.4)));
}

/** 隐藏时降到至少 10s；visible 立即唤醒。false 表示卸载、切会或终态。 */
export function waitForSseRetry(delayMs: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    let timer: number | null = null;
    let settled = false;
    const clearTimer = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const finish = (retry: boolean) => {
      if (settled) return;
      settled = true;
      clearTimer();
      signal.removeEventListener('abort', onAbort);
      document.removeEventListener('visibilitychange', onVisibility);
      resolve(retry);
    };
    const onAbort = () => finish(false);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') finish(true);
    };
    const arm = (requested: number) => {
      if (settled || signal.aborted) return finish(false);
      const delay = document.visibilityState === 'hidden' ? Math.max(requested, HIDDEN_RETRY_MIN_MS) : requested;
      timer = window.setTimeout(() => {
        timer = null;
        if (document.visibilityState === 'hidden') arm(HIDDEN_RETRY_MIN_MS);
        else finish(true);
      }, delay);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    document.addEventListener('visibilitychange', onVisibility);
    arm(delayMs);
  });
}
