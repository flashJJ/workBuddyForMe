/**
 * 可取消等待（v7.35）：收敛 packages/ai 与 packages/voice 两套 sleep。
 *
 * signal 已中断或等待期间中断时，以 DOMException('AbortError') 拒绝；
 * 需要自有错误类型的调用方在 await 处自行转换（如 voice 下载的 DownloadAbortedError）。
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('等待被取消', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('等待被取消', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
