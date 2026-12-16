import { describe, expect, it, vi } from 'vitest';
import {
  isRectCoveringMonitor,
  readForegroundFullscreen,
  readRemoteSession,
  type RoamingWin32Api,
} from './win32-roaming-detector';
import {
  createPetRoamingSignalSource,
  type PetRoamingPowerMonitorLike,
} from './pet-roaming-signals';

type Rect = [number, number, number, number];

function writeRect(buf: Buffer, offset: number, rect: Rect): void {
  buf.writeInt32LE(rect[0], offset);
  buf.writeInt32LE(rect[1], offset + 4);
  buf.writeInt32LE(rect[2], offset + 8);
  buf.writeInt32LE(rect[3], offset + 12);
}

function fakeApi(opts: {
  foreground?: number;
  shell?: number;
  windowRect?: Rect;
  monitorRect?: Rect;
  remote?: number;
  throwOnForeground?: boolean;
} = {}): RoamingWin32Api {
  return {
    GetForegroundWindow: () => {
      if (opts.throwOnForeground) throw new Error('boom');
      return opts.foreground ?? 10;
    },
    GetShellWindow: () => opts.shell ?? 99,
    GetWindowRect: (_hwnd: unknown, buf: unknown) => {
      writeRect(buf as Buffer, 0, opts.windowRect ?? [0, 0, 1920, 1080]);
      return true;
    },
    MonitorFromWindow: () => 7,
    GetMonitorInfoW: (_hmon: unknown, info: unknown) => {
      writeRect(info as Buffer, 4, opts.monitorRect ?? [0, 0, 1920, 1080]);
      return true;
    },
    GetSystemMetrics: () => opts.remote ?? 0,
  } as unknown as RoamingWin32Api;
}

describe('v7.8 Task 6 Win32 全屏与远程会话检测（TR-6.2）', () => {
  it('纯几何：覆盖显示器（含 2px 容差）才算全屏，部分覆盖/负坐标显示器正常判断', () => {
    const monitor = { left: 0, top: 0, right: 1920, bottom: 1080 };
    expect(isRectCoveringMonitor({ left: 0, top: 0, right: 1920, bottom: 1080 }, monitor)).toBe(true);
    expect(isRectCoveringMonitor({ left: 1, top: -1, right: 1919, bottom: 1079 }, monitor)).toBe(true);
    expect(isRectCoveringMonitor({ left: 0, top: 0, right: 1200, bottom: 1080 }, monitor)).toBe(false);
    const leftMonitor = { left: -1920, top: -200, right: 0, bottom: 880 };
    expect(isRectCoveringMonitor(leftMonitor, leftMonitor)).toBe(true);
    expect(isRectCoveringMonitor({ left: 0, top: 0, right: 1920, bottom: 1080 }, leftMonitor)).toBe(false);
  });

  it('前台窗口覆盖显示器→true；普通窗口/桌面外壳→false；无 API/异常→null', () => {
    expect(readForegroundFullscreen(fakeApi())).toBe(true);
    expect(readForegroundFullscreen(fakeApi({
      windowRect: [100, 100, 900, 700],
    }))).toBe(false);
    expect(readForegroundFullscreen(fakeApi({ foreground: 99, shell: 99 }))).toBe(false);
    expect(readForegroundFullscreen(fakeApi({ throwOnForeground: true }))).toBeNull();
    expect(readForegroundFullscreen(null)).toBeNull();
  });

  it('远程会话指标：0→false，非 0→true，无 API→null', () => {
    expect(readRemoteSession(fakeApi({ remote: 0 }))).toBe(false);
    expect(readRemoteSession(fakeApi({ remote: 1 }))).toBe(true);
    expect(readRemoteSession(null)).toBeNull();
  });
});

interface FakePower {
  pm: PetRoamingPowerMonitorLike & { emit(channel: string): void };
  listeners: Map<string, Set<() => void>>;
  state: { locked: boolean; battery: boolean };
}

function createFakePower(): FakePower {
  const listeners = new Map<string, Set<() => void>>();
  const state = { locked: false, battery: false };
  const pm = {
    on: (channel: string, listener: () => void) => {
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel)!.add(listener);
    },
    off: (channel: string, listener: () => void) => {
      listeners.get(channel)?.delete(listener);
    },
    isOnBatteryPower: () => state.battery,
    getSystemIdleState: (threshold: number) => (threshold === 1 && state.locked ? 'locked' : 'active'),
    emit: (channel: string) => {
      for (const listener of [...(listeners.get(channel) ?? [])]) listener();
    },
  };
  return { pm, listeners, state };
}

function createClock() {
  const handlers: Array<() => void> = [];
  const setIntervalFake = vi.fn((cb: () => void) => {
    handlers.push(cb);
    return handlers.length as unknown as ReturnType<typeof setInterval>;
  });
  const clearIntervalFake = vi.fn();
  return {
    setInterval: setIntervalFake,
    clearInterval: clearIntervalFake,
    tick: () => { for (const cb of [...handlers]) cb(); },
    activeTimers: () => handlers.length,
  };
}

describe('漫游暂停信号源（电源事件 + 低频轮询 + 外部注入）', () => {
  it('订阅时挂电源事件与轮询，事件/轮询/刷新更新快照并通知；退订移除监听与定时器', () => {
    const power = createFakePower();
    let fullscreen: boolean | null = false;
    let remote: boolean | null = false;
    const clock = createClock();
    const source = createPetRoamingSignalSource({
      powerMonitor: power.pm,
      readFullscreen: () => fullscreen,
      readRemoteSession: () => remote,
      pollMs: 500,
      setInterval: clock.setInterval as unknown as typeof setInterval,
      clearInterval: clock.clearInterval as unknown as typeof clearInterval,
    });
    const onChange = vi.fn();
    const off = source.subscribe(onChange);
    expect(clock.setInterval).toHaveBeenCalledWith(expect.any(Function), 500);
    expect(power.listeners.get('lock-screen')?.size).toBe(1);
    source.refresh();
    expect(source.read()).toMatchObject({ locked: false, fullscreen: false, remoteSession: false, onBattery: false });

    power.state.locked = true;
    power.pm.emit('lock-screen');
    expect(source.read().locked).toBe(true);
    expect(onChange).toHaveBeenCalled();
    power.pm.emit('unlock-screen');
    expect(source.read().locked).toBe(false);
    power.pm.emit('suspend');
    expect(source.read().suspended).toBe(true);
    power.state.locked = false;
    power.pm.emit('resume');
    expect(source.read().suspended).toBe(false);
    power.state.battery = true;
    power.pm.emit('on-battery');
    expect(source.read().onBattery).toBe(true);
    power.pm.emit('on-ac');
    expect(source.read().onBattery).toBe(false);

    fullscreen = null;
    remote = true;
    const before = onChange.mock.calls.length;
    clock.tick();
    expect(source.read()).toMatchObject({ fullscreen: null, remoteSession: true });
    expect(onChange.mock.calls.length).toBeGreaterThan(before);

    off();
    expect(power.listeners.get('lock-screen')?.size ?? 0).toBe(0);
    expect(clock.clearInterval).toHaveBeenCalled();
  });

  it('会议/演示外部信号仅变化时通知，且保留在快照中', () => {
    const source = createPetRoamingSignalSource({
      powerMonitor: null,
      readFullscreen: () => false,
      readRemoteSession: () => false,
    });
    const onChange = vi.fn();
    const off = source.subscribe(onChange);
    source.refresh();
    onChange.mockClear();
    source.setExternalSignal('meeting', true);
    source.setExternalSignal('meeting', true);
    expect(source.read().meeting).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    source.setExternalSignal('presentation', true);
    expect(source.read().presentation).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(2);
    off();
    source.dispose();
  });
});
