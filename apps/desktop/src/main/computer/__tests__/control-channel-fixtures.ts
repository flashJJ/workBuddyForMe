import { expect, vi } from 'vitest';
import type { ScreenSnapshotResponse } from '@wbfm/shared/schemas';

export const FAKE_SNAPSHOT: ScreenSnapshotResponse = {
  imageBase64: Buffer.from('png-bytes').toString('base64'), mimeType: 'image/png',
  width: 800, height: 600, sourceWidth: 800, sourceHeight: 600,
  originX: 0, originY: 0, scaleFactor: 1,
};

/** v7.10 Task 0：写路由默认关闭的统一错误信封 */
export const WRITE_DISABLED = {
  ok: false, phase: 'pre_execution', errorCode: 'write_channel_disabled', reasonCode: 'DESKTOP_WRITE_DISABLED',
};


export async function post(url: string, token: string | null, body: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

export async function rawRequest(
  url: string, token: string | null, init: { method?: string; contentType?: string; body?: string },
): Promise<{ status: number; json: unknown }> {
  const method = init.method ?? 'POST';
  const headers: Record<string, string> = {};
  if (init.contentType) headers['content-type'] = init.contentType;
  if (token) headers.authorization = `Bearer ${token}`;
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const res = await fetch(url, { method, headers, ...(hasBody ? { body: init.body ?? '{}' } : {}) });
  return { status: res.status, json: await res.json() };
}

/** 全部 11 个写 handler 的 spy，用于断言默认拒绝时到达次数为 0 */
export function createWriteSpies() {
  const ok = async () => ({ ok: true as const });
  return {
    mouseMove: vi.fn(ok), mouseClick: vi.fn(ok), mouseScroll: vi.fn(ok),
    keyboardType: vi.fn(ok), keyboardPress: vi.fn(ok), windowFocus: vi.fn(ok),
    appLaunch: vi.fn(ok), browserOpen: vi.fn(ok), browserClick: vi.fn(ok),
    browserType: vi.fn(ok), browserClose: vi.fn(ok),
  };
}

export function expectWriteDenied(res: { status: number; json: unknown }, label = ''): void {
  expect(res.status, label).toBe(403);
  expect(res.json, label).toEqual(WRITE_DISABLED);
}

export function expectNoWriteCalls(spies: ReturnType<typeof createWriteSpies>): void {
  for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
}
