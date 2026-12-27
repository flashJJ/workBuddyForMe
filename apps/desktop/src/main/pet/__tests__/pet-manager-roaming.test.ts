import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn() } }));

import { PetManager } from '../pet-manager';
import { createFakeMain, createFakePetWindow } from '../pet-test-fixtures';

function createClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number; every?: number }>();
  const setIntervalFake = vi.fn((fn: () => void, interval?: number) => {
    const id = ++seq;
    timers.set(id, { fn, at: now + (interval ?? 0), every: Math.max(1, interval ?? 1) });
    return id as unknown as ReturnType<typeof setInterval>;
  });
  const clearIntervalFake = vi.fn((id: ReturnType<typeof setInterval>) => {
    timers.delete(id as unknown as number);
  });
  const setTimeoutFake = vi.fn((fn: () => void, delay?: number) => {
    const id = ++seq;
    timers.set(id, { fn, at: now + (delay ?? 0) });
    return id as unknown as ReturnType<typeof setTimeout>;
  });
  const clearTimeoutFake = vi.fn((id: ReturnType<typeof setTimeout>) => {
    timers.delete(id as unknown as number);
  });
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > now) break;
      timer.fn();
      if (timer.every) timer.at += timer.every;
      else timers.delete(id);
    }
  };
  return {
    now: () => now, advance, timers,
    setInterval: setIntervalFake, clearInterval: clearIntervalFake,
    setTimeout: setTimeoutFake, clearTimeout: clearTimeoutFake,
  };
}

describe('v7.8 Task 4 PetManager 生命周期与旧定时器隔离（TR-4.3）', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-roam-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  function createManager() {
    const clock = createClock();
    const main = createFakeMain();
    const windows: Array<{
      win: ReturnType<typeof createFakePetWindow>['win'];
      state: { x: number; y: number; width: number; height: number };
      setBounds: ReturnType<typeof vi.fn>;
      setPosition: ReturnType<typeof vi.fn>;
      wc: ReturnType<typeof createFakePetWindow>['wc'];
    }> = [];
    const createWindow = vi.fn(() => {
      const base = createFakePetWindow();
      const state = { x: 321, y: 432, width: 260, height: 340 };
      const setBounds = vi.fn((next: typeof state) => { Object.assign(state, next); });
      const setPosition = vi.fn((x: number, y: number) => { state.x = x; state.y = y; });
      base.win.getBounds = vi.fn(() => ({ ...state }));
      base.win.setBounds = setBounds;
      base.win.setPosition = setPosition;
      windows.push({ win: base.win, state, setBounds, setPosition, wc: base.wc });
      return base.win;
    });
    const manager = new PetManager({
      userDataDir: dir,
      boot: null,
      getMainWindow: () => main,
      createWindow,
      getCursor: () => ({ x: 0, y: 0 }),
      getWorkArea: () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
      getDisplayBounds: () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
      getWindowDisplayId: () => 'display-a',
      listWindows: () => [],
      showContextMenu: () => undefined,
      now: clock.now,
      setInterval: clock.setInterval as unknown as typeof setInterval,
      clearInterval: clock.clearInterval as unknown as typeof clearInterval,
      setTimeout: clock.setTimeout as unknown as typeof setTimeout,
      clearTimeout: clock.clearTimeout as unknown as typeof clearTimeout,
    });
    return { manager, clock, main, windows };
  }

  it('close/open 后漫游定时器清空，旧回调晚到不能移动新窗口；窗口尺寸保持固定', async () => {
    const { manager, clock, windows } = createManager();
    await manager.open('haru');
    expect(windows).toHaveLength(1);
    const before = new Set(clock.timers.keys());
    expect(manager.startRoam({ movementId: 'roam-mgr-1' })).toBe(true);
    const roamIds = [...clock.timers.keys()].filter((id) => !before.has(id));
    expect(roamIds).toHaveLength(1);
    const roamCb = clock.timers.get(roamIds[0]!)!.fn;
    // 真机修复：起步先等待 700ms 转身（22 × 34ms = 748ms）后才移动窗口
    for (let i = 0; i < 22; i += 1) clock.advance(34);
    expect(windows[0]!.setBounds).toHaveBeenCalled();
    const written = windows[0]!.setBounds.mock.calls.at(-1)![0] as typeof windows[0]['state'];
    expect(written.width).toBeGreaterThan(0);
    expect(written.height).toBeGreaterThan(0);
    clock.advance(34);
    const next = windows[0]!.setBounds.mock.calls.at(-1)![0] as typeof windows[0]['state'];
    expect(next.width).toBe(written.width);
    expect(next.height).toBe(written.height);
    expect(manager.getRoamSnapshot().state).toBe('moving');
    await manager.close();
    expect(clock.clearInterval).toHaveBeenCalledWith(roamIds[0]);
    expect(manager.getRoamSnapshot().state).toBe('stopped');
    await manager.open('haru');
    expect(windows).toHaveLength(2);
    windows[1]!.setBounds.mockClear();
    windows[1]!.setPosition.mockClear();
    roamCb(); // 旧定时器晚到
    expect(windows[1]!.setBounds).not.toHaveBeenCalled();
    expect(windows[1]!.setPosition).not.toHaveBeenCalled();
    expect(manager.getRoamSnapshot().state).toBe('stopped');
  });

  it('暂停/恢复与安全归位通过 manager 暴露；菜单/聚焦交互会停止漫游', async () => {
    const { manager, clock, windows } = createManager();
    await manager.open('haru');
    expect(manager.startRoam({ movementId: 'roam-mgr-2' })).toBe(true);
    clock.advance(34);
    expect(manager.pauseRoam('menu')).toBe(true);
    expect(manager.getRoamSnapshot().state).toBe('paused');
    expect(manager.getMotionSnapshot().paused).toBe(true);
    const writesAtPause = windows[0]!.setBounds.mock.calls.length;
    clock.advance(200);
    expect(windows[0]!.setBounds.mock.calls.length).toBe(writesAtPause);
    expect(manager.resumeRoam()).toBe(true);
    expect(manager.getRoamSnapshot().state).toBe('moving');
    expect(manager.returnRoamHome()).toBe(true);
    expect(manager.getRoamSnapshot().state).toBe('returning');
    manager.requestMenu();
    expect(manager.getRoamSnapshot().state).toBe('stopped');
  });
});
