import { describe, expect, it, vi } from 'vitest';
import { INTERNAL_CONTROL_TOKEN_HEADER, type ObservationAnalyzeResponse } from '@wbfm/shared/schemas';
import { createObservationAnalyzeHandler } from '@/lib/server/internal/observation-analyze';

const TOKEN = 'o'.repeat(64);

function makeRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('http://127.0.0.1:42337/api/internal/v1/observation/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const frame = {
  imageBase64: 'aGVsbG8=',
  mimeType: 'image/png' as const,
  width: 10,
  height: 10,
  sourceWidth: 10,
  sourceHeight: 10,
  originX: 0,
  originY: 0,
  scaleFactor: 1,
};

const response: ObservationAnalyzeResponse = {
  status: 'unavailable',
  scene: null,
  audit: {
    at: 1_700_000_000_000,
    provider: 'observation',
    kind: 'screenshot',
    allowed: false,
    reason: 'screenshot-disabled',
    result: 'unavailable',
  },
};

describe('内部观察分析路由（v7.67 M2）', () => {
  it('持有内部凭证且请求合法时调用分析器并返回严格响应', async () => {
    const analyzer = vi.fn(async () => response);
    const handler = createObservationAnalyzeHandler({
      getExpectedToken: () => TOKEN,
      getAnalyzer: () => analyzer,
    });
    const res = await handler(makeRequest({
      mode: 'scheduled',
      frame,
      settings: { petObservationScreenshot: true },
    }, { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(response);
    expect(analyzer).toHaveBeenCalledTimes(1);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('缺凭证/公开 token/浏览器头/未授权请求均被拒绝且不调用分析器', async () => {
    const analyzer = vi.fn(async () => response);
    const handler = createObservationAnalyzeHandler({
      getExpectedToken: () => TOKEN,
      getAnalyzer: () => analyzer,
    });
    const payload = { mode: 'scheduled', frame, settings: {} };
    expect((await handler(makeRequest(payload))).status).toBe(401);
    expect((await handler(makeRequest(payload, { [INTERNAL_CONTROL_TOKEN_HEADER]: 'wrong' }))).status).toBe(401);
    const publicOnly = await handler(makeRequest(payload, { 'x-wbfm-token': 'public' }));
    expect(publicOnly.status).toBe(403);
    expect(await publicOnly.json()).toEqual({ errorCode: 'internal_forbidden_context' });
    const browser = await handler(makeRequest(payload, {
      [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN,
      origin: 'http://127.0.0.1:42337',
    }));
    expect(browser.status).toBe(403);
    expect(analyzer).not.toHaveBeenCalled();
  });

  it('非法请求体/未知字段返回 422 invalid_args；非 POST 返回 405', async () => {
    const analyzer = vi.fn(async () => response);
    const handler = createObservationAnalyzeHandler({
      getExpectedToken: () => TOKEN,
      getAnalyzer: () => analyzer,
    });
    const headers = { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN };
    expect((await handler(makeRequest('not json', headers))).status).toBe(422);
    const injected = await handler(makeRequest({
      mode: 'scheduled',
      frame,
      settings: {},
      command: 'mouse_click',
    }, headers));
    expect(injected.status).toBe(422);
    expect(await injected.json()).toEqual({ errorCode: 'invalid_args' });
    const badFrame = await handler(makeRequest({
      mode: 'scheduled',
      frame: { ...frame, imageBase64: '' },
      settings: {},
    }, headers));
    expect(badFrame.status).toBe(422);
    expect(analyzer).not.toHaveBeenCalled();
    const get = await handler(new Request('http://127.0.0.1:42337/api/internal/v1/observation/analyze', { method: 'GET' }));
    expect(get.status).toBe(405);
  });
});
