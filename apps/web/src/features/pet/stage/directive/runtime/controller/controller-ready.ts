/** 首条 IPC 可能早于 VRM canvas/controller effect 接线；只等待短暂挂载宽限期。 */
export const CONTROLLER_READY_GRACE_MS = 2_000;
const POLL_MS = 50;

export async function waitForDirectiveController<T extends object>(options: {
  controllerRef: { current: unknown };
  signal?: AbortSignal;
  isCancelled?: () => boolean;
  timeoutMs?: number;
}): Promise<T | null> {
  const deadline = Date.now() + (options.timeoutMs ?? CONTROLLER_READY_GRACE_MS);
  while (Date.now() < deadline) {
    const current = options.controllerRef.current;
    if (current && typeof current === 'object') return current as T;
    if (options.signal?.aborted || options.isCancelled?.()) return null;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, POLL_MS);
      function done() {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        resolve();
      }
      function onAbort() { done(); }
      options.signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
  const last = options.controllerRef.current;
  return last && typeof last === 'object' ? last as T : null;
}
