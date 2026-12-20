import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  globalShortcut: { register: () => true, unregisterAll: () => undefined },
}));

import { createStageStopActiveRuns, runLocalEmergencyStop } from './stop-active-runs';

describe('v7.71 U5-2：desktop 本地急停/舞台停止通知（门禁 11/12）', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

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

  it('舞台互斥/关窗：本地同步停止先于非阻塞 HTTP stop-all，并透传 stage-mutex/close 来源', () => {
    const order: string[] = [];
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      order.push('fetch');
      return { ok: true, json: async () => ({ data: { stopped: 2 } }) } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);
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
    expect(order).toEqual(['inputs', 'roam', 'cancel', 'fetch']);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:42399/api/tasks/stop-all',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ source: 'stage-mutex' }),
        headers: expect.objectContaining({
          'x-wbfm-token': 'tok-test',
          'content-type': 'application/json',
        }),
      }),
    );

    order.length = 0;
    fetchMock.mockClear();
    hook('close');
    expect(order).toEqual(['inputs', 'roam', 'cancel', 'fetch']);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ body: JSON.stringify({ source: 'close' }) });
  });

  it('HTTP 停止在 4xx/网络异常时不抛出且不影响本地同步停止（非阻塞）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 }) as Response));
    const inputs = vi.fn();
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hook = createStageStopActiveRuns({
      computer: () => ({ emergencyStopInputs: inputs }),
      pet: () => ({ emergencyStopRoaming: vi.fn(), cancelDirective: vi.fn() }),
      getManagedServer: () => null,
    });
    expect(() => hook('close')).not.toThrow();
    expect(inputs).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(consoleSpy).toHaveBeenCalled();
  });
});
