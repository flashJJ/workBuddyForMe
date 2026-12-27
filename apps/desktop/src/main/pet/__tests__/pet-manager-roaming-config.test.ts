import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PetRoamingSignalSnapshot } from '@wbfm/shared/pet';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn() } }));

import { PetManager } from '../pet-manager';
import {
  ROAMING_PRODUCT_SPAN_DIP, ROAMING_PRODUCT_SPEED_DIP_PER_S,
} from '../motion/pet-roaming-path';
import type { PetRoamingSignalSource } from '../roaming/pet-roaming-signals';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../pet-test-fixtures';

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
      if (timer.every) timer.at += timer.every;
      else timers.delete(id);
      timer.fn();
    }
  };
  return {
    now: () => now, advance,
    setInterval: setIntervalFake, clearInterval: clearIntervalFake,
    setTimeout: setTimeoutFake, clearTimeout: clearTimeoutFake,
  };
}

describe('v7.8 Task 6 PetManager 漫游设置/暂停/托盘/急停联动（TR-6.1–6.3）', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-roam-cfg-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  function createManager(onLocalStop?: (reason: string) => void) {
    const clock = createClock();
    const main = createFakeMain();
    const ipc = createFakeIpc();
    const windows: Array<{
      win: ReturnType<typeof createFakePetWindow>['win'];
      wc: ReturnType<typeof createFakePetWindow>['wc'];
      state: { x: number; y: number; width: number; height: number };
      setBounds: ReturnType<typeof vi.fn>;
    }> = [];
    const createWindow = vi.fn(() => {
      const base = createFakePetWindow();
      const state = { x: 321, y: 432, width: 260, height: 340 };
      const setBounds = vi.fn((next: typeof state) => { Object.assign(state, next); });
      base.win.getBounds = vi.fn(() => ({ ...state }));
      base.win.setBounds = setBounds;
      base.win.setPosition = vi.fn((x: number, y: number) => { state.x = x; state.y = y; });
      windows.push({ win: base.win, wc: base.wc, state, setBounds });
      return base.win;
    });
    let snapshot: PetRoamingSignalSnapshot = {
      locked: false, suspended: false, fullscreen: false, meeting: false,
      presentation: false, onBattery: false, remoteSession: false,
    };
    const listeners = new Set<() => void>();
    const signals: PetRoamingSignalSource = {
      read: () => ({ ...snapshot }),
      refresh: () => undefined,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      setExternalSignal: (name, active) => {
        if (snapshot[name] === active) return;
        snapshot = { ...snapshot, [name]: active };
        for (const listener of [...listeners]) listener();
      },
      setPowerMonitor: () => undefined,
      dispose: () => listeners.clear(),
    };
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
      roamingSignals: signals,
      now: clock.now,
      setInterval: clock.setInterval as unknown as typeof setInterval,
      clearInterval: clock.clearInterval as unknown as typeof clearInterval,
      setTimeout: clock.setTimeout as unknown as typeof setTimeout,
      clearTimeout: clock.clearTimeout as unknown as typeof clearTimeout,
      ...(onLocalStop ? { onLocalStop } : {}),
    });
    manager.registerIpc(ipc.ipc);
    const setSignal = (patch: Partial<PetRoamingSignalSnapshot>) => {
      snapshot = { ...snapshot, ...patch };
      for (const listener of [...listeners]) listener();
    };
    return { manager, clock, main, ipc, windows, setSignal };
  }

  it('默认关闭；PET 窗口上报开启/关闭与非法载荷校验，广播幂等且所有窗口一致', async () => {
    const { manager, ipc, windows, clock, main } = createManager();
    await manager.open('haru');
    expect(windows).toHaveLength(1);
    expect(manager.getRoamSnapshot().state).toBe('idle');
    expect(manager.isRoamingAvailable()).toBe(false);
    const petSender = windows[0]!.wc;
    const mainSender = main.webContents;

    const enabled = { enabled: true, scope: 'current-display', pausePolicy: 'conservative' };
    // 非桌宠窗发送的配置被拒绝
    ipc.emit('pet:roaming-config', mainSender, enabled);
    expect(manager.getRoamSnapshot().state).toBe('idle');
    ipc.emit('pet:roaming-config', petSender, enabled);
    // 渲染层尚未加载完成：不启动窗移
    expect(manager.getRoamSnapshot().state).toBe('idle');
    ipc.emit('pet:roaming-ready', mainSender, true);
    ipc.emit('pet:roaming-ready', petSender, 'yes');
    expect(manager.getRoamSnapshot().state).toBe('idle');
    ipc.emit('pet:roaming-ready', petSender, true);
    expect(manager.getRoamSnapshot().state).toBe('moving');
    expect(manager.getRoamSnapshot().speedDip).toBe(ROAMING_PRODUCT_SPEED_DIP_PER_S);
    const roamPath = manager.getRoamSnapshot().path;
    expect(roamPath[1]!.x - roamPath[0]!.x).toBe(ROAMING_PRODUCT_SPAN_DIP);
    expect(manager.isRoamingAvailable()).toBe(true);
    // 真机修复：起步先等待 700ms 转身（22 × 34ms = 748ms）后才移动窗口
    for (let i = 0; i < 22; i += 1) clock.advance(34);
    expect(windows[0]!.setBounds).toHaveBeenCalled();
    // 广播同一配置（来自设置同步）幂等
    ipc.emit('pet:roaming-config', petSender, enabled);
    expect(manager.getRoamSnapshot().state).toBe('moving');
    // 非法载荷不改变已开启状态
    ipc.emit('pet:roaming-config', petSender, { enabled: 'yes' });
    ipc.emit('pet:roaming-config', petSender, { enabled: false });
    expect(manager.getRoamSnapshot().state).toBe('moving');
    ipc.emit('pet:roaming-config', petSender, { ...enabled, enabled: false });
    expect(manager.getRoamSnapshot().state).toBe('stopped');
    expect(manager.isRoamingAvailable()).toBe(false);
  });

  it('渲染层步态让位 IPC：仅接受当前 pet sender 布尔值，暂停窗移并在解除后经宽限恢复', async () => {
    const { manager, ipc, windows, clock, main } = createManager();
    await manager.open('haru');
    const petSender = windows[0]!.wc;
    ipc.emit('pet:roaming-ready', petSender, true);
    ipc.emit('pet:roaming-config', petSender, { enabled: true, scope: 'current-display', pausePolicy: 'conservative' });
    expect(manager.getRoamSnapshot().state).toBe('moving');
    ipc.emit('pet:roaming-blocked', main.webContents, true);
    ipc.emit('pet:roaming-blocked', petSender, 'yes');
    expect(manager.getRoamSnapshot().state).toBe('moving');
    ipc.emit('pet:roaming-blocked', petSender, true);
    expect(manager.getRoamSnapshot().state).toBe('paused');
    expect(manager.isRoamingPaused()).toBe(true);
    const writes = windows[0]!.setBounds.mock.calls.length;
    clock.advance(2000);
    expect(windows[0]!.setBounds).toHaveBeenCalledTimes(writes);
    ipc.emit('pet:roaming-blocked', petSender, false);
    clock.advance(2999);
    expect(manager.getRoamSnapshot().state).toBe('paused');
    clock.advance(1);
    expect(manager.getRoamSnapshot().state).toBe('moving');
    expect(manager.isRoamingPaused()).toBe(false);
  });

  it('系统阻塞暂停并由宽限恢复；托盘暂停/回原位；急停停止窗口与移动事件', async () => {
    const localStops: string[] = [];
    const { manager, ipc, windows, clock, setSignal, main } = createManager((reason) => localStops.push(reason));
    await manager.open('haru');
    const petSender = windows[0]!.wc;
    const mainSender = main.webContents;
    ipc.emit('pet:roaming-ready', petSender, true);
    ipc.emit('pet:roaming-config', petSender, {
      enabled: true, scope: 'current-display', pausePolicy: 'conservative',
    });
    expect(manager.getRoamSnapshot().state).toBe('moving');

    setSignal({ locked: true });
    expect(manager.getRoamSnapshot().state).toBe('paused');
    expect(manager.isRoamingPaused()).toBe(true);
    clock.advance(5000);
    expect(manager.getRoamSnapshot().state).toBe('paused');
    setSignal({ locked: false });
    clock.advance(2999);
    expect(manager.getRoamSnapshot().state).toBe('paused');
    clock.advance(1);
    expect(manager.getRoamSnapshot().state).toBe('moving');
    expect(manager.isRoamingPaused()).toBe(false);

    // 非主窗调用停止/归位被拒绝
    expect(await ipc.invoke('pet:roaming-return-home', petSender)).toBe(false);
    expect(await ipc.invoke('pet:roaming-return-home', mainSender)).toBe(true);
    expect(manager.getRoamSnapshot().state).toBe('returning');
    // 真机修复：返航先等待 700ms 转身（22 × 34ms = 748ms）后才写窗归位
    for (let i = 0; i < 22; i += 1) clock.advance(34);
    expect(manager.getRoamSnapshot().state).toBe('idle');
    expect(manager.isRoamingPaused()).toBe(true);

    // 托盘/设置开关：取消暂停后经宽限重新启动
    expect(manager.toggleRoamingPause()).toBe(true);
    clock.advance(3000);
    expect(manager.getRoamSnapshot().state).toBe('moving');

    // 全局急停：窗口移动停止 + 广播 stop 事件 + 仲裁无活动请求
    manager.emergencyStopRoaming();
    expect(manager.getRoamSnapshot().state).toBe('stopped');
    expect(manager.getMotionSnapshot().active).toBeNull();
    expect(manager.isRoamingPaused()).toBe(true);
    // v7.10 Task 5：急停同步通知本地 stop epoch（与 input 队列/写守卫同一代际）
    expect(localStops).toContain('pet_emergency_stop');
    const sendMock = vi.mocked(windows[0]!.wc.send);
    expect(sendMock.mock.calls.some(([channel, event]) =>
      channel === 'pet:roaming-motion' && (event as { kind?: string } | undefined)?.kind === 'stop')).toBe(true);
    const writes = windows[0]!.setBounds.mock.calls.length;
    clock.advance(1000);
    expect(windows[0]!.setBounds).toHaveBeenCalledTimes(writes);

    // 关闭再打开：已开启配置保留，但新窗口加载完成前不移动，ready 后继续漫游且尺寸固定
    await manager.close();
    await manager.open('haru');
    expect(windows).toHaveLength(2);
    expect(manager.getRoamSnapshot().state).not.toBe('moving');
    ipc.emit('pet:roaming-ready', windows[1]!.wc, true);
    expect(manager.getRoamSnapshot().state).toBe('moving');
  });
});
