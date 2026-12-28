import { describe, expect, it, vi } from 'vitest';
import {
  INTERNAL_CONTROL_TOKEN_HEADER,
  type ObservationAnalyzeResponse,
  type ObservationSceneSummary,
} from '@wbfm/shared/schemas';
import { createObservationAnalyzeHandler, createObservationClearHandler } from '@/lib/server/internal/observation-analyze';
import { clearRecentObservationScene, getRecentObservationScene } from '@/lib/server/observation/scene-store';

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

const scene: ObservationSceneSummary = {
  at: 1_700_000_000_000,
  source: 'screenshot',
  provider: 'local',
  fingerprint: 'obs:abc12345',
  summary: '用户在编辑器写文档',
  salience: 'normal',
  sensitive: false,
  targets: [],
};

describe('内部观察分析路由（v7.67 M2/M3）', () => {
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

  it('成功场景写入短 TTL store；敏感/不可用清空；内部 clear 端点清空', async () => {
    const okResponse: ObservationAnalyzeResponse = {
      status: 'ok',
      scene,
      audit: {
        at: 1_700_000_000_000,
        provider: 'observation',
        kind: 'screenshot',
        allowed: true,
        reason: 'user-once',
        result: 'success',
      },
    };
    const handler = createObservationAnalyzeHandler({
      getExpectedToken: () => TOKEN,
      getAnalyzer: () => vi.fn(async () => okResponse),
    });
    const res = await handler(makeRequest({
      mode: 'user_once',
      frame,
      settings: { petObservationScreenshot: true },
    }, { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN }));
    expect(res.status).toBe(200);
    expect(getRecentObservationScene()).toEqual(scene);

    const clear = createObservationClearHandler({ getExpectedToken: () => TOKEN });
    const clearRes = await clear(makeRequest({}, { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN }));
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({ cleared: true });
    expect(getRecentObservationScene()).toBeNull();
    expect((await clear(makeRequest({}, { [INTERNAL_CONTROL_TOKEN_HEADER]: 'wrong' }))).status).toBe(401);

    clearRecentObservationScene();
    const sensitiveHandler = createObservationAnalyzeHandler({
      getExpectedToken: () => TOKEN,
      getAnalyzer: () => vi.fn(async () => ({
        ...okResponse,
        status: 'sensitive' as const,
        scene: null,
        audit: { ...okResponse.audit, reason: 'sensitive-scene', result: 'empty' as const },
      })),
    });
    expect(getRecentObservationScene()).toBeNull();
    await sensitiveHandler(makeRequest({
      mode: 'scheduled', frame, settings: { petObservationScreenshot: true },
    }, { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN }));
    expect(getRecentObservationScene()).toBeNull();
  });

  it('分析在途期间 clear 后，迟到结果不得把旧场景写回短 TTL store', async () => {
    let resolveAnalysis!: (value: ObservationAnalyzeResponse) => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const analyzer = vi.fn(() => new Promise<ObservationAnalyzeResponse>((resolve) => {
      resolveAnalysis = resolve;
      markStarted();
    }));
    const handler = createObservationAnalyzeHandler({
      getExpectedToken: () => TOKEN,
      getAnalyzer: () => analyzer,
    });
    const clear = createObservationClearHandler({ getExpectedToken: () => TOKEN });
    const headers = { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN };
    const pending = handler(makeRequest({
      mode: 'user_once', frame, settings: { petObservationScreenshot: true },
    }, headers));
    await started;
    expect(analyzer).toHaveBeenCalledTimes(1);
    expect((await clear(makeRequest({}, headers))).status).toBe(200);
    resolveAnalysis({
      status: 'ok',
      scene,
      audit: {
        at: 1_700_000_000_000, provider: 'observation', kind: 'screenshot',
        allowed: true, reason: 'user-once', result: 'success',
      },
    });
    const res = await pending;
    expect(res.status).toBe(200);
    expect(getRecentObservationScene()).toBeNull();
    clearRecentObservationScene();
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
