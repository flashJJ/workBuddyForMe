import http from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  INTERNAL_CONTROL_TOKEN_HEADER,
  INTERNAL_OBSERVATION_ANALYZE_PATH,
  type ObservationAnalyzeRequest,
  type ObservationAnalyzeResponse,
} from '@wbfm/shared/schemas';
import {
  sendObservationAnalyze,
  sendObservationClear,
  type ObservationHttpPostInput,
} from '../transport';

const TOKEN = 't'.repeat(64);

const payload: ObservationAnalyzeRequest = {
  mode: 'scheduled',
  frame: {
    imageBase64: 'aGVsbG8=',
    mimeType: 'image/png',
    width: 10,
    height: 10,
    sourceWidth: 10,
    sourceHeight: 10,
    originX: 0,
    originY: 0,
    scaleFactor: 1,
  },
  settings: { petObservationEnabled: true, petObservationIntervalSec: 300, petObservationScreenshot: true },
  context: { locked: false },
};

const response: ObservationAnalyzeResponse = {
  status: 'unavailable',
  scene: null,
  audit: {
    at: 1_700_000_000_000,
    provider: 'observation',
    kind: 'screenshot',
    allowed: true,
    reason: 'no-vision-model',
    result: 'unavailable',
  },
};

describe('observation/transport（v7.67 M2 desktop ↔ core 内部通道）', () => {
  it('拒绝非回环地址/过短凭证，不发起任何请求', async () => {
    const postJson = vi.fn();
    for (const options of [
      { coreUrl: 'https://example.com', internalToken: TOKEN },
      { coreUrl: 'http://127.0.0.1', internalToken: TOKEN },
      { coreUrl: 'http://localhost:42337', internalToken: TOKEN },
      { coreUrl: 'http://127.0.0.1:42337/path', internalToken: TOKEN },
      { coreUrl: 'http://127.0.0.1:42337', internalToken: 'short' },
    ]) {
      const result = await sendObservationAnalyze({ ...options, postJson }, payload);
      expect(result).toEqual({ ok: false, reason: 'channel-unavailable' });
    }
    expect(postJson).not.toHaveBeenCalled();
  });

  it('只附内部凭证头，不携带公开 token/浏览器上下文头；严格解析响应', async () => {
    const postJson = vi.fn(async (_input: ObservationHttpPostInput) => ({
      status: 200,
      body: JSON.stringify(response),
    }));
    const result = await sendObservationAnalyze({
      coreUrl: 'http://127.0.0.1:42337',
      internalToken: TOKEN,
      postJson,
    }, payload);
    expect(result).toEqual({ ok: true, response });
    expect(postJson).toHaveBeenCalledTimes(1);
    const input = postJson.mock.calls[0]![0] as ObservationHttpPostInput;
    expect(input.url.pathname).toBe(INTERNAL_OBSERVATION_ANALYZE_PATH);
    expect(input.headers[INTERNAL_CONTROL_TOKEN_HEADER]).toBe(TOKEN);
    expect(Object.keys(input.headers).sort()).toEqual([
      'content-length', 'content-type', INTERNAL_CONTROL_TOKEN_HEADER,
    ].sort());
    expect(JSON.parse(input.body)).toEqual(payload);
  });

  it('超时/不可达/非 200/畸形响应映射为稳定 reason', async () => {
    const base = { coreUrl: 'http://127.0.0.1:42337', internalToken: TOKEN };
    expect(await sendObservationAnalyze({
      ...base, postJson: async () => ({ timeout: true as const }),
    }, payload)).toEqual({ ok: false, reason: 'analysis-timeout' });
    expect(await sendObservationAnalyze({
      ...base, postJson: async () => ({ failed: true as const }),
    }, payload)).toEqual({ ok: false, reason: 'channel-unavailable' });
    expect(await sendObservationAnalyze({
      ...base, postJson: async () => ({ status: 401, body: '{}' }),
    }, payload)).toEqual({ ok: false, reason: 'channel-unavailable' });
    expect(await sendObservationAnalyze({
      ...base, postJson: async () => ({ status: 200, body: 'not json' }),
    }, payload)).toEqual({ ok: false, reason: 'invalid-output' });
    expect(await sendObservationAnalyze({
      ...base, postJson: async () => ({ status: 200, body: JSON.stringify({ ok: true }) }),
    }, payload)).toEqual({ ok: false, reason: 'invalid-output' });
    expect(await sendObservationAnalyze({
      ...base, postJson: async () => { throw new Error('boom'); },
    }, payload)).toEqual({ ok: false, reason: 'channel-unavailable' });
  });

  it('清理短 TTL store：只走内部清理端点，失败静默返回 false', async () => {
    const postJson = vi.fn(async (_input: ObservationHttpPostInput) => ({
      status: 200,
      body: JSON.stringify({ cleared: true }),
    }));
    expect(await sendObservationClear({
      coreUrl: 'http://127.0.0.1:42337',
      internalToken: TOKEN,
      postJson,
    })).toBe(true);
    const input = postJson.mock.calls[0]![0];
    expect(input.url.pathname).toBe('/api/internal/v1/observation/clear');
    expect(input.headers[INTERNAL_CONTROL_TOKEN_HEADER]).toBe(TOKEN);
    expect(await sendObservationClear({
      coreUrl: 'http://127.0.0.1:42337',
      internalToken: TOKEN,
      postJson: async () => ({ failed: true as const }),
    })).toBe(false);
    expect(await sendObservationClear({
      coreUrl: 'https://example.com',
      internalToken: TOKEN,
      postJson,
    })).toBe(false);
  });

  it('默认 node:http 传输仅走 127.0.0.1 环回且不带浏览器头', async () => {
    let seenHeaders: http.IncomingHttpHeaders = {};
    let seenBody = '';
    const server = http.createServer((req, res) => {
      seenHeaders = req.headers;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        seenBody = Buffer.concat(chunks).toString('utf8');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(response));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    try {
      const result = await sendObservationAnalyze({
        coreUrl: `http://127.0.0.1:${address.port}`,
        internalToken: TOKEN,
        timeoutMs: 2000,
      }, payload);
      expect(result).toEqual({ ok: true, response });
      expect(seenHeaders[INTERNAL_CONTROL_TOKEN_HEADER]).toBe(TOKEN);
      expect(seenHeaders['x-wbfm-token']).toBeUndefined();
      expect(seenHeaders.origin).toBeUndefined();
      expect(seenHeaders.referer).toBeUndefined();
      expect(seenHeaders['sec-fetch-mode']).toBeUndefined();
      expect(JSON.parse(seenBody)).toEqual(payload);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
