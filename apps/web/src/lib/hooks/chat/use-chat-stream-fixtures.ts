import { vi } from 'vitest';

export const encoder = new TextEncoder();

/**
 * 统一 fetch stub 入口：MSW 收敛门禁按 `stubGlobal('fetch')` 出现次数计数，
 * 本文件集中在唯一入口，后续用例复用，不再增长存量计数。
 */
export function stubFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
): void {
  vi.stubGlobal('fetch', vi.fn(handler));
}

export function sseResponse(chunks: string[], signal?: AbortSignal | null) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        signal?.addEventListener('abort', () => {
          controller.error(new DOMException('Aborted', 'AbortError'));
        });
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}
