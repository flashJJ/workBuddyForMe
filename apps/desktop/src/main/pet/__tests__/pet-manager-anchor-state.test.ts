import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn(), popup: vi.fn() } }));

import {
  PET_WINDOW_ANCHOR_STATE_CHANNEL,
  PetWindowAnchorStateTracker,
  parsePetWindowAnchorStateEvent,
  type PetWindowAnchorStateEvent,
} from '@wbfm/shared/pet';
import { PetManager } from '../pet-manager';
import type { PetManagerDeps, PetWebContentsLike } from '../pet-types';
import type { WindowAnchorObservation } from '../../pet-sit/window-anchor/contracts';
import type { PetContextMenuActions } from '../pet-menu';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../pet-test-fixtures';

function sentCalls(wc: PetWebContentsLike): unknown[][] {
  return (wc.send as unknown as ReturnType<typeof vi.fn>).mock.calls as unknown[][];
}

function anchorEvents(wc: PetWebContentsLike): PetWindowAnchorStateEvent[] {
  return sentCalls(wc)
    .filter((call) => call[0] === PET_WINDOW_ANCHOR_STATE_CHANNEL)
    .map((call) => call[1] as PetWindowAnchorStateEvent);
}

function validEvent(generation: number): PetWindowAnchorStateEvent {
  return {
    status: 'attached', reason: null, edge: 'top',
    contact: { offsetX: 0, offsetY: 0, contactToleranceDip: 8 },
    actualSpeedDip: 0, targetSpeedDip: 0, movementId: null,
    petWindowGeneration: generation, anchorGeneration: 1, timestamp: 1,
  };
}

describe('v7.11 Task 3：PetManager 锚点状态广播、用户接管与生命周期', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-anchor-state-'));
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
    const targetRect = { x: 350, y: 980, width: 500, height: 400 };
    const timers = new Map<number, () => void>();
    let timerSeq = 0;
    const listWindows = vi.fn(() => [{ handle: 7, rect: { ...targetRect } }]);
    const probe = vi.fn((hwnd: number): WindowAnchorObservation => ({
      identity: { hwnd, pid: 2000, threadId: 88, className: 'TargetClass', userData: 'u1' },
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
    let menuActions: PetContextMenuActions | null = null;
    const showContextMenu = vi.fn((_win: unknown, actions: PetContextMenuActions) => {
      menuActions = actions;
    });
    const deps: PetManagerDeps = {
      userDataDir: dir, boot: null, getMainWindow: () => main, createWindow, showContextMenu,
      getCursor: () => ({ ...cursor }),
      getWorkArea: () => monitor.workAreaDip,
      getDisplayBounds: () => monitor.workAreaDip,
      getWindowDisplayId: () => 'display-1',
      listWindows, probeWindowAnchor: probe, readWindowAnchorRect: readRect,
      resolveAnchorMonitor: () => monitor,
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
      cursor = { x: 450, y: 550 };
      ipcKit.emit('pet:drag-begin', pet.wc);
      now += 1100;
      cursor = { x: 460, y: 560 };
      ipcKit.emit('pet:drag-to', pet.wc);
      ipcKit.emit('pet:drag-end', pet.wc);
      const added = [...timers.entries()].filter(([id]) => !beforeIds.has(id));
      const entry = added.at(-1);
      if (!entry) throw new Error('未创建锚点跟随定时器');
      // 推进一次跟随 tick，让合并的锚点写窗落地（后续重复拖拽从稳定位置开始）
      now += 50;
      entry[1]();
      return { timerId: entry[0], timer: entry[1], pet };
    };
    return {
      manager, timers, main, showContextMenu,
      getPet: () => pet,
      getMenuActions: () => menuActions,
      advance: (ms: number) => { now += ms; },
      attachCurrent,
    };
  }

  it('吸附后广播合法锚点事件；只向当前窗口代际发送（旧代际被拦截）', async () => {
    const h = setup();
    await h.manager.open('haru');
    const attached = h.attachCurrent();
    const events = anchorEvents(attached.pet.wc);
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) expect(parsePetWindowAnchorStateEvent(event)).toEqual(event);
    expect(events.some((e) => e.status === 'attached')).toBe(true);
    expect(events.find((e) => e.status === 'attached')).toMatchObject({
      reason: null, edge: 'top', petWindowGeneration: 1, anchorGeneration: 1,
      contact: { offsetX: 60, offsetY: -480, contactToleranceDip: 8 },
    });
    expect(events.find((e) => e.status === 'attached')?.movementId).toMatch(/^sit-1-/);

    const internals = h.manager as unknown as { sendWindowAnchorState(event: PetWindowAnchorStateEvent): void };
    const before = sentCalls(attached.pet.wc).length;
    internals.sendWindowAnchorState(validEvent(0));
    internals.sendWindowAnchorState(validEvent(2));
    expect(sentCalls(attached.pet.wc).length).toBe(before);
    internals.sendWindowAnchorState(validEvent(1));
    expect(sentCalls(attached.pet.wc).length).toBe(before + 1);
  });

  it('附着期间每 500ms 心跳 attached，渲染层 1500ms stale 守卫不会误清空坐姿', async () => {
    const h = setup();
    await h.manager.open('haru');
    const attached = h.attachCurrent();
    const timer = attached.timer;
    expect(timer).not.toBeNull();
    const renderer = new PetWindowAnchorStateTracker();
    let seen = 0;
    let now = 0;
    const pump = () => {
      const events = anchorEvents(attached.pet.wc);
      for (; seen < events.length; seen += 1) renderer.apply(events[seen], now);
      return events;
    };
    pump();
    // 模拟 3.2s 的真实跟随 tick（50ms）：足以越过 1500ms stale 窗口多次。
    for (let i = 0; i < 64; i += 1) {
      h.advance(50);
      now += 50;
      timer!();
      pump();
      expect(renderer.read(now).status).toBe('attached');
    }
    const attachedEvents = pump().filter((e) => e.status === 'attached');
    expect(attachedEvents.length).toBeGreaterThanOrEqual(6);
    let maxGap = 0;
    for (let i = 1; i < attachedEvents.length; i += 1) {
      maxGap = Math.max(maxGap, attachedEvents[i]!.timestamp - attachedEvents[i - 1]!.timestamp);
    }
    expect(maxGap).toBeLessThanOrEqual(600);
    expect(renderer.read(now + 1000).status).toBe('attached');
  });

  it('急停：立即取消锚点跟随/转场并保留仲裁无活动请求，旧 timer 不再写入', async () => {
    const h = setup();
    await h.manager.open('haru');
    const attached = h.attachCurrent();
    expect(h.timers.has(attached.timerId)).toBe(true);
    h.manager.emergencyStopRoaming();
    expect(h.timers.has(attached.timerId)).toBe(false);
    expect(h.manager.getMotionSnapshot().active).toBeNull();
    expect(anchorEvents(attached.pet.wc).at(-1)).toMatchObject({ status: 'detached', reason: 'stopped' });
    const stopped = attached.pet.currentBounds();
    attached.timer();
    expect(attached.pet.currentBounds()).toEqual(stopped);
  });

  it('关窗/重开：停止锚点、旧 timer 不写不发；新窗事件使用新代际且不泄漏给旧窗', async () => {
    const h = setup();
    await h.manager.open('haru');
    const first = h.attachCurrent();
    const countBeforeClose = anchorEvents(first.pet.wc).length;
    await h.manager.close();
    expect(h.timers.size).toBe(0);
    const afterClose = anchorEvents(first.pet.wc);
    expect(afterClose.length).toBeGreaterThanOrEqual(countBeforeClose);
    expect(afterClose.at(-1)).toMatchObject({ status: 'detached', reason: 'stopped', petWindowGeneration: 1 });
    const boundsAfterClose = first.pet.currentBounds();
    const countAfterClose = afterClose.length;
    first.timer();
    expect(first.pet.currentBounds()).toEqual(boundsAfterClose);
    expect(anchorEvents(first.pet.wc).length).toBe(countAfterClose);

    await h.manager.open('haru');
    const second = h.attachCurrent();
    const secondEvents = anchorEvents(second.pet.wc);
    expect(secondEvents.length).toBeGreaterThan(0);
    expect(secondEvents.every((e) => parsePetWindowAnchorStateEvent(e) !== null)).toBe(true);
    // 关窗 resetAfterClose 已换代（+1），重开 attachWindow 再换代（+1）：代际从 1 升到 3
    expect(secondEvents.every((e) => e.petWindowGeneration === 3)).toBe(true);
    expect(secondEvents.some((e) => e.status === 'attached' && e.anchorGeneration === 2)).toBe(true);
    expect(anchorEvents(first.pet.wc).length).toBe(countAfterClose);
  });

  it('菜单/聚焦/私聊用户接管：立即停止锚点跟随并广播 detached，不留旧 timer 写入', async () => {
    const h = setup();
    await h.manager.open('haru');

    const first = h.attachCurrent();
    expect(h.timers.has(first.timerId)).toBe(true);
    h.manager.requestMenu();
    expect(h.showContextMenu).toHaveBeenCalledTimes(1);
    expect(h.timers.has(first.timerId)).toBe(false);
    expect(anchorEvents(first.pet.wc).at(-1)).toMatchObject({ status: 'detached', reason: 'stopped' });
    const frozen = first.pet.currentBounds();
    first.timer();
    expect(first.pet.currentBounds()).toEqual(frozen);

    const second = h.attachCurrent();
    expect(h.timers.has(second.timerId)).toBe(true);
    h.getMenuActions()!.focusMain();
    expect(h.timers.has(second.timerId)).toBe(false);
    expect(h.main.focus).toHaveBeenCalled();
    expect(anchorEvents(second.pet.wc).at(-1)).toMatchObject({ status: 'detached', reason: 'stopped' });
    const secondStopped = second.pet.currentBounds();
    second.timer();
    expect(second.pet.currentBounds()).toEqual(secondStopped);

    const third = h.attachCurrent();
    expect(h.timers.has(third.timerId)).toBe(true);
    h.getMenuActions()!.requestChat('greet');
    expect(h.timers.has(third.timerId)).toBe(false);
    expect(h.main.webContents.send).toHaveBeenCalledWith('pet:chat-request', 'greet');
    expect(anchorEvents(third.pet.wc).at(-1)).toMatchObject({ status: 'detached', reason: 'stopped' });
    const thirdStopped = third.pet.currentBounds();
    third.timer();
    expect(third.pet.currentBounds()).toEqual(thirdStopped);
    expect(anchorEvents(third.pet.wc).every((e) => parsePetWindowAnchorStateEvent(e) !== null)).toBe(true);
  });
});
