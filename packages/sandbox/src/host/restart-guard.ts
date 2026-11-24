/** 宿主崩溃重启窗口限次（v5.2）：窗口内达到上限后标记不可用 */
export interface RestartGuard {
  record(now?: number): { restarts: number; exhausted: boolean };
}

export function createRestartGuard(limit: number, windowMs: number): RestartGuard {
  let timestamps: number[] = [];
  return {
    record(now = Date.now()) {
      timestamps = timestamps.filter((ts) => now - ts < windowMs);
      timestamps.push(now);
      const restarts = timestamps.length;
      return { restarts, exhausted: restarts >= limit };
    },
  };
}
