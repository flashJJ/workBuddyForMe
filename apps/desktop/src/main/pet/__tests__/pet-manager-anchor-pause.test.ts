import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn(), popup: vi.fn() } }));

import {
  PET_WINDOW_ANCHOR_STATE_CHANNEL,
  type PetRoamingSignalSnapshot,
  type PetWindowAnchorStateEvent,
} from '@wbfm/shared/pet';
import { PetManager } from '../pet-manager';
import type { PetManagerDeps, PetWebContentsLike, PetWindowLike } from '../pet-types';
import type { PetRoamingSignalSource } from '../roaming/pet-roaming-signals';
import type { PetSitController } from '../../pet-sit/pet-sit-controller';
import type { WindowAnchorObservation } from '../../pet-sit/window-anchor/contracts';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../pet-test-fixtures';

const UNPAUSED: PetRoamingSignalSnapshot = {
  locked: false, suspended: false, fullscreen: false,
  meeting: false, presentation: false, onBattery: false, remoteSession: false,
};

function anchorEvents(wc: PetWebContentsLike): PetWindowAnchorStateEvent[] {
  return (wc.send as unknown as ReturnType<typeof vi.fn>).mock.calls
    .filter((call) => call[0] === PET_WINDOW_ANCHOR_STATE_CHANNEL)
    .map((call) => call[1] as PetWindowAnchorStateEvent);
}

function makeSignals(initial: PetRoamingSignalSnapshot = UNPAUSED) {
  let snapshot = { ...initial };
  const listeners = new Set<() => void>();
  const stats = { subscribes: 0, unsubscribes: 0 };
  const notify = () => { for (const listener of [...listeners]) listener(); };
  const source: PetRoamingSignalSource = {
    read: () => ({ ...snapshot }),
    refresh: () => undefined,
    subscribe: (listener) => {
      stats.subscribes += 1;
      listeners.add(listener);
      return () => {
        stats.unsubscribes += 1;
        listeners.delete(listener);
      };
    },
    setExternalSignal: (name, active) => {
      if (snapshot[name] === active) return;
      snapshot = { ...snapshot, [name]: active };
      notify();
    },
    setPowerMonitor: () => undefined,
    dispose: () => { listeners.clear(); },
  };
  return {
    source, stats,
    listenerCount: () => listeners.size,
    set: (patch: Partial<PetRoamingSignalSnapshot>) => {
      snapshot = { ...snapshot, ...patch };
      notify();
    },
  };
}

function sitOf(manager: PetManager): PetSitController {
  return (manager as unknown as { sit: PetSitController }).sit;
}

describe('v7.11 Task 5：窗口锚点跟随接入既有暂停矩阵', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-anchor-pause-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  function setup(signalSnapshot: PetRoamingSignalSnapshot = UNPAUSED) {
    let now = 0;
    let cursor = { x: 450, y: 550 };
    const targetRect = { x: 350, y: 980, width: 500, height: 400 };
    const timers = new Map<number, () => void>();
    let timerSeq = 0;
    const probe = vi.fn((hwnd: number): WindowAnchorObservation => ({
      identity: { hwnd, pid: 2000, threadId: 88, className: 'TargetClass', userData: 'u1' },
      rectDip: { ...targetRect },
      visible: true, minimized: false, cloaked: false, toolWindow: false,
      noActivate: false, layered: false,
    }));
    const signals = makeSignals(signalSnapshot);
    const buildPet = () => {
      const created = createFakePetWindow();
      let bounds = { x: 400, y: 500, width: 270, height: 480 };
      (created.win.getBounds as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({ ...bounds }));
      created.setPosition.mockImplementation((x: number, y: number) => {
        bounds = { ...bounds, x, y };
      });
      created.win.setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
        bounds = { ...next };
      }) as unknown as PetWindowLike['setBounds'];
      return created;
    };
    let pet = buildPet();
    const createWindow = vi.fn(() => {
      pet = buildPet();
      return pet.win;
    });
    const main = createFakeMain();
    const workArea = { x: 0, y: 0, width: 1920, height: 1200 };
    const deps: PetManagerDeps = {
      userDataDir: dir, boot: null, getMainWindow: () => main, createWindow,
      showContextMenu: vi.fn(),
      getCursor: () => ({ ...cursor }),
      getWorkArea: () => workArea,
      getDisplayBounds: () => workArea,
      getWindowDisplayId: () => 'display-1',
      listWindows: vi.fn(() => [{ handle: 7, rect: { ...targetRect } }]),
      probeWindowAnchor: probe,
      readWindowAnchorRect: vi.fn(() => ({ ...targetRect })),
      resolveAnchorMonitor: () => ({
        displayId: 'display-1', physicalOrigin: { x: 0, y: 0 }, dipOrigin: { x: 0, y: 0 },
        scaleFactor: 1.5, workAreaDip: { x: 0, y: 0, width: 1920, height: 1200 }, geometryVersion: 1,
      }),
      roamingSignals: signals.source,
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
    const sit = sitOf(manager);
    const writeCount = () => {
      const boundsCalls = (pet.win.setBounds as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
      return boundsCalls + pet.setPosition.mock.calls.length;
    };
    const attachCurrent = () => {
      const beforeIds = new Set(timers.keys());
      cursor = { x: 450, y: 550 };
      ipcKit.emit('pet:drag-begin', pet.wc);
      now += 1100;
      cursor = { x: 460, y: 560 };
      ipcKit.emit('pet:drag-to', pet.wc);
      now += 60; // 避开仲裁 50ms 合并窗，让吸附后的首次对齐立即写窗
      ipcKit.emit('pet:drag-end', pet.wc);
      const added = [...timers.entries()].filter(([id]) => !beforeIds.has(id));
      const entry = added.at(-1) ?? null;
      return { timerId: entry?.[0] ?? null, timer: entry?.[1] ?? null, pet };
    };
    const lastTimer = () => {
      const entry = [...timers.entries()].at(-1);
      return entry ? { id: entry[0], tick: entry[1] } : null;
    };
    return {
      manager, sit, timers, signals, probe, attachCurrent, lastTimer, writeCount,
      getPet: () => pet,
      advance: (ms: number) => { now += ms; },
    };
  }

  it('锁定/睡眠/全屏/未确认全屏/会议/演示/电池/远程：暂停跟随不写窗，解除后恢复', async () => {
    const h = setup();
    await h.manager.open('haru');
    const baseTimers = h.timers.size;
    const cases: Array<[string, Partial<PetRoamingSignalSnapshot>]> = [
      ['locked', { locked: true }],
      ['suspended', { suspended: true }],
      ['fullscreen', { fullscreen: true }],
      ['fullscreen-unknown', { fullscreen: null }],
      ['meeting', { meeting: true }],
      ['presentation', { presentation: true }],
      ['battery', { onBattery: true }],
      ['remote-session', { remoteSession: true }],
    ];
    for (const [label, patch] of cases) {
      h.signals.set({ ...UNPAUSED });
      const attached = h.attachCurrent();
      expect(attached.timer, label).not.toBeNull();
      expect(h.sit.getAnchorSnapshot().status, label).toBe('attached');
      expect(h.timers.size, label).toBe(baseTimers + 1);
      const writesBefore = h.writeCount();
      // 信号变化后下一次低频复核 tick（500ms）即暂停，且不产生新的窗口写入。
      h.signals.set(patch);
      h.advance(500);
      attached.timer!();
      expect(h.timers.size, label).toBe(baseTimers);
      expect(h.sit.getAnchorSnapshot().status, label).toBe('paused');
      expect(h.timers.size, label).toBe(baseTimers);
      expect(h.writeCount(), label).toBe(writesBefore);
      attached.timer!();
      expect(h.writeCount(), label).toBe(writesBefore);
      // 解除阻塞：订阅信号源收到变化后恢复跟随（重新校验身份并重建跟随定时器）。
      h.signals.set({ ...UNPAUSED });
      expect(h.sit.getAnchorSnapshot().status, label).toBe('attached');
      expect(h.timers.size, label).toBe(baseTimers + 1);
      const resumed = h.lastTimer()!;
      h.advance(60);
      resumed.tick();
      expect(h.writeCount(), label).toBeGreaterThan(writesBefore);
      h.sit.stop();
      expect(h.signals.listenerCount(), label).toBe(0);
    }
  });

  it('仅在暂停期间订阅信号源，暂停/恢复/脱离不残留订阅或额外定时器', async () => {
    const h = setup();
    await h.manager.open('haru');
    const baseTimers = h.timers.size;
    expect(h.signals.stats.subscribes).toBe(0);
    const attached = h.attachCurrent();
    expect(attached.timer).not.toBeNull();
    // attached 阶段不订阅信号源（由身份复核 tick 刷新判定），避免常驻轮询定时器。
    expect(h.signals.listenerCount()).toBe(0);
    expect(h.signals.stats.subscribes).toBe(0);

    h.signals.set({ locked: true });
    h.advance(500);
    attached.timer!();
    expect(h.sit.getAnchorSnapshot().status).toBe('paused');
    expect(h.signals.listenerCount()).toBe(1);
    expect(h.timers.size).toBe(baseTimers);

    // 暂停期间脱离（如用户接管/关窗）：退订信号源，后续信号变化不触发任何写入。
    const writesBeforeStop = h.writeCount();
    h.sit.stop();
    expect(h.signals.listenerCount()).toBe(0);
    expect(h.signals.stats.subscribes).toBe(h.signals.stats.unsubscribes);
    h.signals.set({ locked: false });
    expect(h.writeCount()).toBe(writesBeforeStop);
    expect(h.sit.getAnchorSnapshot().status).toBe('detached');
    expect(anchorEvents(h.getPet().wc).at(-1)).toMatchObject({ status: 'detached', reason: 'stopped' });
  });

  it('会议/演示外部信号立即暂停与恢复；恢复时身份变化则安全脱离', async () => {
    const h = setup();
    await h.manager.open('haru');
    const baseTimers = h.timers.size;
    const attached = h.attachCurrent();
    expect(attached.timer).not.toBeNull();
    const writes = h.writeCount();

    h.manager.setRoamingExternalSignal('meeting', true);
    expect(h.sit.getAnchorSnapshot().status).toBe('paused');
    expect(h.timers.size).toBe(baseTimers);
    attached.timer!();
    expect(h.writeCount()).toBe(writes);

    // 目标窗口身份变化（PID/类名/线程任意变化）：恢复前重新校验不得通过，应安全脱离。
    h.probe.mockImplementation((hwnd: number): WindowAnchorObservation => ({
      identity: { hwnd, pid: 9999, threadId: 88, className: 'TargetClass', userData: 'u1' },
      rectDip: { x: 350, y: 980, width: 500, height: 400 },
      visible: true, minimized: false, cloaked: false, toolWindow: false,
      noActivate: false, layered: false,
    }));
    h.manager.setRoamingExternalSignal('meeting', false);
    expect(h.sit.getAnchorSnapshot().status).toBe('detached');
    expect(h.signals.listenerCount()).toBe(0);
    expect(h.timers.size).toBe(baseTimers);
    expect(anchorEvents(h.getPet().wc).at(-1)).toMatchObject({ status: 'detached', reason: 'identity-unverified' });
  });

  it('未附着时信号变化不创建订阅/定时器，也不写窗', async () => {
    const h = setup();
    await h.manager.open('haru');
    const baseTimers = h.timers.size;
    const before = h.writeCount();
    h.signals.set({ locked: true });
    h.manager.setRoamingExternalSignal('presentation', true);
    expect(h.signals.listenerCount()).toBe(0);
    expect(h.timers.size).toBe(baseTimers);
    expect(h.writeCount()).toBe(before);
    expect(h.sit.getAnchorSnapshot().status).toBe('idle');
  });
});
