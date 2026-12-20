import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  register: vi.fn((_accelerator: string, _callback: () => void) => true),
  unregisterAll: vi.fn(),
}));

vi.mock('electron', () => ({
  globalShortcut: { register: mocks.register, unregisterAll: mocks.unregisterAll },
}));

import { registerGlobalShortcuts } from '../../global-shortcuts';

function handlerFor(accelerator: string): () => void {
  const call = mocks.register.mock.calls.find(([key]) => key === accelerator);
  if (!call) throw new Error(`未注册快捷键：${accelerator}`);
  return call[1] as () => void;
}

describe('全局快捷键急停联动（v7.8 TR-6.3）', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    mocks.register.mockClear();
  });

  it('Ctrl+Alt+Esc 同步触发本地急停联动，并继续 POST /api/tasks/stop-all 停止任务', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: { stopped: 2 } }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const onEmergencyStop = vi.fn();
    registerGlobalShortcuts({
      getMainWindow: () => null,
      getManagedServer: () => null,
      onEmergencyStop,
    });
    handlerFor('CommandOrControl+Alt+Escape')();
    expect(onEmergencyStop).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/tasks\/stop-all$/),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('本地急停同步先于 HTTP stop-all（输入队列/漫游/角色指令先停，不等待远端）', async () => {
    const order: string[] = [];
    const fetchMock = vi.fn(async () => {
      order.push('fetch');
      return { ok: true, json: async () => ({ data: { stopped: 1 } }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    registerGlobalShortcuts({
      getMainWindow: () => null,
      getManagedServer: () => null,
      onEmergencyStop: () => order.push('local'),
    });
    handlerFor('CommandOrControl+Alt+Escape')();
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['local', 'fetch']);
  });

  it('本地联动抛错不阻止任务急停 HTTP 调用', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ data: { stopped: 0 } }) }));
    vi.stubGlobal('fetch', fetchMock);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    registerGlobalShortcuts({
      getMainWindow: () => null,
      getManagedServer: () => null,
      onEmergencyStop: () => { throw new Error('boom'); },
    });
    expect(() => handlerFor('CommandOrControl+Alt+Escape')()).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(errorSpy).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalled();
  });
});
