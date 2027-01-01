import { describe, expect, it, vi } from 'vitest';
import { INTERNAL_CONTROL_TOKEN_HEADER } from '@wbfm/shared/schemas';
import { createShutdownHandler } from './shutdown';

const TOKEN = 's'.repeat(64);
const URL = 'http://127.0.0.1:42337/api/internal/v1/shutdown';

function makeRequest(headers: Record<string, string> = {}): Request {
  return new Request(URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: '{}',
  });
}

describe('托管服务优雅关闭端点（REL-03）', () => {
  it('无内部凭证 401，不触发清理/退出', async () => {
    const dispose = vi.fn(async () => undefined);
    const exit = vi.fn();
    const handler = createShutdownHandler({ getExpectedToken: () => TOKEN, dispose, exit });
    const res = await handler(makeRequest());
    expect(res.status).toBe(401);
    expect(dispose).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it('带 WBFM 公开 token 或浏览器头 403（仅主进程内部凭证可用）', async () => {
    const dispose = vi.fn(async () => undefined);
    const exit = vi.fn();
    const handler = createShutdownHandler({ getExpectedToken: () => TOKEN, dispose, exit });
    const withPublic = await handler(makeRequest({
      [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN,
      'x-wbfm-token': 'public',
    }));
    expect(withPublic.status).toBe(403);
    const withOrigin = await handler(makeRequest({
      [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN,
      origin: 'http://127.0.0.1:42337',
    }));
    expect(withOrigin.status).toBe(403);
    expect(dispose).not.toHaveBeenCalled();
  });

  it('合法请求 202，随后清理并退出', async () => {
    const dispose = vi.fn(async () => undefined);
    const exit = vi.fn();
    const handler = createShutdownHandler({ getExpectedToken: () => TOKEN, dispose, exit });
    const res = await handler(makeRequest({ [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ accepted: true });
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
