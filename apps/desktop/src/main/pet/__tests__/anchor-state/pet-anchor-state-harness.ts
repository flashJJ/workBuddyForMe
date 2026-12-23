import { vi } from 'vitest';
import {
  PET_WINDOW_ANCHOR_STATE_CHANNEL,
  type PetWindowAnchorStateEvent,
} from '@wbfm/shared/pet';
import { PetManager } from '../../pet-manager';
import type { PetManagerDeps, PetWebContentsLike } from '../../pet-types';
import type { WindowAnchorObservation } from '../../../pet-sit/window-anchor/contracts';
import type { PetContextMenuActions } from '../../pet-menu';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../../pet-test-fixtures';
import { makeSignals } from '../pet-manager-anchor-pause-fixtures';

export function sentCalls(wc: PetWebContentsLike): unknown[][] {
  return (wc.send as unknown as ReturnType<typeof vi.fn>).mock.calls as unknown[][];
}

export function anchorEvents(wc: PetWebContentsLike): PetWindowAnchorStateEvent[] {
  return sentCalls(wc)
    .filter((call) => call[0] === PET_WINDOW_ANCHOR_STATE_CHANNEL)
    .map((call) => call[1] as PetWindowAnchorStateEvent);
}

export function validEvent(generation: number): PetWindowAnchorStateEvent {
  return {
    status: 'attached', reason: null, edge: 'top',
    contact: { offsetX: 0, offsetY: 0, contactToleranceDip: 8 },
    actualSpeedDip: 0, targetSpeedDip: 0, movementId: null,
    petWindowGeneration: generation, anchorGeneration: 1, timestamp: 1,
  };
}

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

export function setup(dir: string) {
    let now = 0;
    let cursor = { x: 450, y: 550 };
    const targetRect = { x: 350, y: 980, width: 500, height: 400 };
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
