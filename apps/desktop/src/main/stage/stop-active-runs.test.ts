import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

vi.mock('electron', () => ({
  globalShortcut: { register: () => true, unregisterAll: () => undefined },
}));

import { createStageStopActiveRuns, runLocalEmergencyStop } from './stop-active-runs';

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('等待异步 stop-all 断言超时');
}

describe('v7.71 U5-2：desktop 本地急停/舞台停止通知（门禁 11/12）', () => {
  it('本地急停先停输入队列，再停漫游/指令，三步各自异常隔离', () => {
    const order: string[] = [];
    runLocalEmergencyStop({
      computer: () => ({ emergencyStopInputs: () => order.push('inputs') }),
      pet: () => ({
        emergencyStopRoaming: () => order.push('roam'),
        cancelDirective: () => order.push('cancel'),
      }),
    });
    expect(order).toEqual(['inputs', 'roam', 'cancel']);

    const isolated: string[] = [];
    expect(() => runLocalEmergencyStop({
      computer: () => ({ emergencyStopInputs: () => { isolated.push('inputs'); throw new Error('boom'); } }),
      pet: () => ({
        emergencyStopRoaming: () => isolated.push('roam'),
        cancelDirective: () => isolated.push('cancel'),
      }),
    })).not.toThrow();
    expect(isolated).toEqual(['inputs', 'roam', 'cancel']);

    const roamThrows: string[] = [];
    runLocalEmergencyStop({
      computer: () => ({ emergencyStopInputs: () => roamThrows.push('inputs') }),
      pet: () => ({
        emergencyStopRoaming: () => { roamThrows.push('roam'); throw new Error('roam'); },
        cancelDirective: () => roamThrows.push('cancel'),
      }),
    });
    expect(roamThrows).toEqual(['inputs', 'roam', 'cancel']);

    const inputs = vi.fn();
    expect(() => runLocalEmergencyStop({
      computer: () => ({ emergencyStopInputs: inputs }),
      pet: () => { throw new Error('pet getter failed'); },
    })).not.toThrow();
    expect(inputs).toHaveBeenCalledTimes(1);
  });

  it('舞台互斥/关窗：本地同步停止先于非阻塞 HTTP stop-all，并透传 stage-mutex/close 来源', async () => {
    const order: string[] = [];
    const requests: Array<{ url: string; method: string; token: string | null; contentType: string | null; body: string }> = [];
    server.use(http.post('*/api/tasks/stop-all', async ({ request }) => {
      order.push('fetch');
      requests.push({
        url: request.url,
        method: request.method,
        token: request.headers.get('x-wbfm-token'),
        contentType: request.headers.get('content-type'),
        body: await request.text(),
      });
      return HttpResponse.json({ data: { stopped: 2 } });
    }));
    const managed = { url: 'http://127.0.0.1:42399', token: 'tok-test' } as never;
    const hook = createStageStopActiveRuns({
      computer: () => ({ emergencyStopInputs: () => order.push('inputs') }),
      pet: () => ({
        emergencyStopRoaming: () => order.push('roam'),
        cancelDirective: () => order.push('cancel'),
      }),
      getManagedServer: () => managed,
    });

    hook('stage-mutex');
    expect(order).toEqual(['inputs', 'roam', 'cancel']);
    await waitFor(() => requests.length === 1);
    expect(order).toEqual(['inputs', 'roam', 'cancel', 'fetch']);
    expect(requests[0]).toEqual({
      url: 'http://127.0.0.1:42399/api/tasks/stop-all',
      method: 'POST',
      token: 'tok-test',
      contentType: 'application/json',
      body: JSON.stringify({ source: 'stage-mutex' }),
    });

    order.length = 0;
    hook('close');
    await waitFor(() => requests.length === 2);
    expect(order).toEqual(['inputs', 'roam', 'cancel', 'fetch']);
    expect(requests[1]!.body).toBe(JSON.stringify({ source: 'close' }));
  });

  it('HTTP 停止在 4xx/网络异常时不抛出且不影响本地同步停止（非阻塞）', async () => {
    server.use(http.post('*/api/tasks/stop-all', () => HttpResponse.json({}, { status: 500 })));
    const inputs = vi.fn();
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hook = createStageStopActiveRuns({
      computer: () => ({ emergencyStopInputs: inputs }),
      pet: () => ({ emergencyStopRoaming: vi.fn(), cancelDirective: vi.fn() }),
      getManagedServer: () => null,
    });
    expect(() => hook('close')).not.toThrow();
    expect(inputs).toHaveBeenCalledTimes(1);
    await waitFor(() => consoleSpy.mock.calls.length > 0);
    expect(consoleSpy).toHaveBeenCalled();
  });
});
