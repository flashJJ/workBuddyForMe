import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn(), popup: vi.fn() } }));

import { PetManager } from '../pet-manager';
import type { PetManagerDeps } from '../pet-types';
import type { WindowAnchorObservation } from '../../pet-sit/window-anchor/contracts';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../pet-test-fixtures';
import { makeSignals } from './pet-manager-anchor-pause-fixtures';

describe('v7.11 Task 2：PetManager 关窗/换窗/崩溃/退出锚点清理与旧定时器代际', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-anchor-life-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  function makePet(initial = { x: 400, y: 500, width: 270, height: 480 }) {
    const pet = createFakePetWindow();
    let bounds = { ...initial };
    (pet.win.getBounds as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({ ...bounds }));
    pet.setPosition.mockImplementation((x: number, y: number) => {
      bounds = { ...bounds, x, y };
    });
    pet.win.setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
      bounds = { ...next };
    });
    return { ...pet, currentBounds: () => ({ ...bounds }) };
  }

  function setup() {
    let now = 0;
    let cursor = { x: 450, y: 550 };
    let targetRect = { x: 350, y: 980, width: 500, height: 400 };
    const timers = new Map<number, () => void>();
    let timerSeq = 0;
    const listWindows = vi.fn(() => [{ handle: 7, rect: { ...targetRect } }]);
    const probe = vi.fn((hwnd: number): WindowAnchorObservation => ({
      identity: { hwnd, pid: process.pid + 1, threadId: 88, className: 'TargetClass', userData: 'u1' },
      rectDip: { ...targetRect },
      visible: true, minimized: false, cloaked: false, toolWindow: false,
      noActivate: false, layered: false,
    }));
    const readRect = vi.fn(() => ({ ...targetRect }));
    const monitor = {
      displayId: 'display-1', physicalOrigin: { x: 0, y: 0 }, dipOrigin: { x: 0, y: 0 },
      scaleFactor: 1.5, workAreaDip: { x: 0, y: 0, width: 1920, height: 1200 }, geometryVersion: 1,
    };
    let pet = makePet();
    const createWindow = vi.fn(() => {
      pet = makePet();
      return pet.win;
    });
    const main = createFakeMain();
    const deps: PetManagerDeps = {
      userDataDir: dir, boot: null, getMainWindow: () => main, createWindow,
      getCursor: () => ({ ...cursor }),
      getWorkArea: () => monitor.workAreaDip,
      getDisplayBounds: () => monitor.workAreaDip,
      getWindowDisplayId: () => 'display-1',
      listWindows, probeWindowAnchor: probe, readWindowAnchorRect: readRect,
      resolveAnchorMonitor: () => monitor,
      // 非 Windows CI 上全屏/远程会话探测返回 null，保守策略会暂停跟随；测试注入未暂停信号源。
      roamingSignals: makeSignals().source,
      now: () => now,
      setInterval: ((fn: () => void) => {
        const id = ++timerSeq;
        timers.set(id, fn);
        return id as unknown as ReturnType<typeof setInterval>;
      }) as typeof setInterval,
      clearInterval: ((id: ReturnType<typeof setInterval>) => {
        timers.delete(id as unknown as number);
      }) as typeof clearInterval,
    };
    const manager = new PetManager(deps);
    const ipcKit = createFakeIpc();
    manager.registerIpc(ipcKit.ipc);
    const attachCurrent = () => {
      const beforeIds = new Set(timers.keys());
      targetRect = { x: 350, y: 980, width: 500, height: 400 };
      cursor = { x: 450, y: 550 };
      ipcKit.emit('pet:drag-begin', pet.wc);
      now += 1100;
      cursor = { x: 460, y: 560 };
      ipcKit.emit('pet:drag-to', pet.wc);
      ipcKit.emit('pet:drag-end', pet.wc);
      const added = [...timers.entries()].filter(([id]) => !beforeIds.has(id));
      const timer = added.at(-1)?.[1];
      if (!timer) throw new Error('未创建锚点跟随定时器');
      return { timer, pet };
    };
    return {
      manager, ipcKit, timers, probe, readRect, listWindows,
      getPet: () => pet,
      advance: (ms: number) => { now += ms; },
      setTargetRect: (next: typeof targetRect) => { targetRect = { ...next }; },
      attachCurrent,
    };
  }

  it('关窗/重开/退出：清理锚点；旧 timer 不能写新窗；重开不残留锚点', async () => {
    const h = setup();
    await h.manager.open('haru');
    const first = h.attachCurrent();
    h.setTargetRect({ x: 350, y: 1020, width: 500, height: 400 });
    h.advance(50);
    first.timer();
    expect(first.pet.currentBounds().y).toBe(1020 - 480);
    expect(h.listWindows).toHaveBeenCalledTimes(1);
    expect(h.probe).toHaveBeenCalled();
    expect(h.readRect).toHaveBeenCalled();

    await h.manager.close();
    expect(h.timers.size).toBe(0);
    await h.manager.open('haru');
    const secondPet = h.getPet();
    const secondBounds = secondPet.currentBounds();
    first.timer();
    expect(secondPet.currentBounds()).toEqual(secondBounds);

    const second = h.attachCurrent();
    const secondBoundsBeforeQuit = second.pet.currentBounds();
    h.manager.prepareQuit();
    expect(h.timers.size).toBe(0);
    second.timer();
    expect(second.pet.currentBounds()).toEqual(secondBoundsBeforeQuit);
    expect(h.manager.isOpen()).toBe(false);
  });

  it('渲染进程崩溃路径清理锚点；旧 timer 迟到调用不抛错、不再写窗口', async () => {
    const h = setup();
    await h.manager.open('haru');
    const attached = h.attachCurrent();
    const boundsBefore = attached.pet.currentBounds();
    const onMock = attached.pet.wc.on as unknown as ReturnType<typeof vi.fn>;
    const crashHandler = onMock.mock.calls.find((call) => call[0] === 'render-process-gone')?.[1] as
      | ((event: unknown, details: unknown) => void)
      | undefined;
    expect(crashHandler).toBeTypeOf('function');
    crashHandler!({}, { reason: 'crashed', exitCode: 1 });
    await Promise.resolve();
    await Promise.resolve();
    expect(h.manager.isOpen()).toBe(false);
    expect(() => attached.timer()).not.toThrow();
    expect(attached.pet.currentBounds()).toEqual(boundsBefore);
  });
});
