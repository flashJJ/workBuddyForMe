import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

const mocks = vi.hoisted(() => ({
  register: vi.fn((_accelerator: string, _callback: () => void) => true),
  unregisterAll: vi.fn(),
}));

vi.mock('electron', () => ({
  globalShortcut: { register: mocks.register, unregisterAll: mocks.unregisterAll },
}));

import { registerGlobalShortcuts } from '../../global-shortcuts';

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function waitForRequests(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('等待 stop-all HTTP 请求超时');
}

function handlerFor(accelerator: string): () => void {
  const call = mocks.register.mock.calls.find(([key]) => key === accelerator);
  if (!call) throw new Error(`未注册快捷键：${accelerator}`);
  return call[1] as () => void;
}

describe('全局快捷键急停联动（v7.8 TR-6.3）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mocks.register.mockClear();
  });

  it('Ctrl+Alt+Esc 同步触发本地急停联动，并继续 POST /api/tasks/stop-all 停止任务', async () => {
    const requests: Array<{ url: string; method: string }> = [];
    server.use(http.post('*/api/tasks/stop-all', ({ request }) => {
      requests.push({ url: request.url, method: request.method });
      return HttpResponse.json({ data: { stopped: 2 } });
    }));
    const onEmergencyStop = vi.fn();
    registerGlobalShortcuts({
      getManagedServer: () => null,
      onEmergencyStop,
    });
    handlerFor('CommandOrControl+Alt+Escape')();
    expect(onEmergencyStop).toHaveBeenCalledTimes(1);
    await waitForRequests(() => requests.length === 1);
    expect(requests[0]!.url).toMatch(/\/api\/tasks\/stop-all$/);
    expect(requests[0]!.method).toBe('POST');
  });

  it('本地急停同步先于 HTTP stop-all（输入队列/漫游/角色指令先停，不等待远端）', async () => {
    const order: string[] = [];
    server.use(http.post('*/api/tasks/stop-all', () => {
      order.push('fetch');
      return HttpResponse.json({ data: { stopped: 1 } });
    }));
    registerGlobalShortcuts({
      getManagedServer: () => null,
      onEmergencyStop: () => order.push('local'),
    });
    handlerFor('CommandOrControl+Alt+Escape')();
    await waitForRequests(() => order.includes('fetch'));
    expect(order).toEqual(['local', 'fetch']);
  });

  it('本地联动抛错不阻止任务急停 HTTP 调用', async () => {
    const requests: string[] = [];
    server.use(http.post('*/api/tasks/stop-all', ({ request }) => {
      requests.push(request.url);
      return HttpResponse.json({ data: { stopped: 0 } });
    }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    registerGlobalShortcuts({
      getManagedServer: () => null,
      onEmergencyStop: () => { throw new Error('boom'); },
    });
    expect(() => handlerFor('CommandOrControl+Alt+Escape')()).not.toThrow();
    await waitForRequests(() => requests.length === 1);
    expect(errorSpy).toHaveBeenCalled();
    expect(requests).toHaveLength(1);
  });

  it('仅注册 Ctrl+Alt+Esc 为系统级全局热键；Ctrl+K / Ctrl+/ 不再在后台抢占焦点（UX-06）', () => {
    const status = registerGlobalShortcuts({ getManagedServer: () => null, onEmergencyStop: () => {} });
    expect(mocks.register.mock.calls.map(([accelerator]) => accelerator)).toEqual([
      'CommandOrControl+Alt+Escape',
    ]);
    expect(status).toEqual({ emergencyStop: true });
  });

  it('急停热键被其他应用占用时返回失败状态并记录错误，供快捷键浮层提示冲突', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.register.mockReturnValueOnce(false);
    const status = registerGlobalShortcuts({ getManagedServer: () => null, onEmergencyStop: () => {} });
    expect(status).toEqual({ emergencyStop: false });
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Ctrl+Alt+Esc 注册失败'));
  });
});
