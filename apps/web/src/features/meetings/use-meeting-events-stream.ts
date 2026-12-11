'use client';

import { SseReader } from '@/lib/api/sse-reader';

export interface MeetingStreamFrame {
  event: string;
  data: unknown;
}

interface StreamOptions {
  url: string;
  headers?: HeadersInit;
  signal: AbortSignal;
  onFrame: (frame: MeetingStreamFrame) => void;
  onClosed?: () => void | Promise<void>;
  onRecover?: () => void | Promise<void>;
  isActive: () => boolean;
  setConnection?: (state: 'connecting' | 'live' | 'retrying' | 'offline') => void;
  initialDelayMs?: number;
  maxDelayMs?: number;
  random?: () => number;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
  documentRef?: Document;
}

/** 会场只读 SSE：意外 EOF/网络错误有界重连；主动 abort、终态和切会不重连。 */
export async function consumeMeetingEventStream(options: StreamOptions): Promise<void> {
  const {
    url, headers, signal, onFrame, onClosed, isActive,
    initialDelayMs = 500, maxDelayMs = 10_000, random = Math.random,
    setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, documentRef = document,
  } = options;
  let attempt = 0;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const wait = (delay: number) => new Promise<void>((resolve) => {
    const onAbort = () => {
      if (idleTimer) clearTimeoutFn(idleTimer);
      signal.removeEventListener('abort', onAbort);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    idleTimer = setTimeoutFn(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delay);
  });

  while (!signal.aborted && isActive()) {
    options.setConnection?.(attempt === 0 ? 'connecting' : 'retrying');
    try {
      const response = await fetch(url, { ...(headers ? { headers } : {}), signal });
      if (!response.ok || !response.body) throw new Error(`SSE ${response.status}`);
      if (attempt > 0 && options.onRecover) await options.onRecover();
      if (signal.aborted || !isActive()) {
        // 主动中止/失活时释放连接；取消失败不影响退出流。
        await response.body.cancel().catch(() => null);
        break;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseReader();
      attempt = 0;
      options.setConnection?.('live');
      for (;;) {
        const { done, value } = await reader.read();
        if (done || signal.aborted) break;
        for (const raw of parser.feed(decoder.decode(value, { stream: true }))) onFrame(raw);
        if (!isActive()) break;
      }
    } catch {
      // 网络错误由退避重连处理；主动 abort 在循环条件中退出。
    } finally {
      if (!signal.aborted && isActive()) await onClosed?.();
    }
    if (signal.aborted || !isActive()) break;
    attempt += 1;
    const exponential = Math.min(maxDelayMs, initialDelayMs * 2 ** Math.min(attempt - 1, 8));
    const jitter = 0.8 + random() * 0.4;
    const hidden = documentRef.visibilityState === 'hidden';
    const delay = hidden ? Math.max(maxDelayMs, exponential) : Math.round(exponential * jitter);
    await wait(delay);
    if (hidden && !signal.aborted && documentRef.visibilityState === 'hidden') {
      const visible = new Promise<void>((resolve) => {
        const cleanup = () => {
          documentRef.removeEventListener('visibilitychange', onVisible);
          signal.removeEventListener('abort', onAbort);
        };
        const onVisible = () => {
          if (documentRef.visibilityState === 'visible') { cleanup(); resolve(); }
        };
        const onAbort = () => { cleanup(); resolve(); };
        documentRef.addEventListener('visibilitychange', onVisible);
        signal.addEventListener('abort', onAbort, { once: true });
        onVisible();
      });
      await visible;
    }
  }
  options.setConnection?.('offline');
}
