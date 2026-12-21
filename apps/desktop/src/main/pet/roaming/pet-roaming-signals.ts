/**
 * v7.8 Task 6：桌宠漫游暂停信号源（锁屏/睡眠/全屏/会议/演示/电池/远程会话）。
 * Electron powerMonitor 事件 + 低频轮询（默认 1s，仅在有订阅者时运行），
 * Win32 检测只读取几何与系统指标；会议/演示由应用/测试显式注入。
 */
import { powerMonitor } from 'electron';
import type { PetRoamingSignalSnapshot } from '@wbfm/shared/pet';
import { readForegroundFullscreen, readRemoteSession } from './win32-roaming-detector';

export type PetRoamingExternalSignal = 'meeting' | 'presentation';

export interface PetRoamingSignalSource {
  read(): PetRoamingSignalSnapshot;
  refresh(): void;
  subscribe(listener: () => void): () => void;
  /**
   * v7.11 Task 5：仅挂载 powerMonitor 事件监听（锁屏/睡眠/电源）供锚点跟随感知，
   * 不启动 1s 轮询定时器；返回释放函数，可重复调用安全。
   */
  retainPowerEvents?(): () => void;
  setExternalSignal(name: PetRoamingExternalSignal, active: boolean): void;
  setPowerMonitor(pm: PetRoamingPowerMonitorLike | null): void;
  dispose(): void;
}

export interface PetRoamingPowerMonitorLike {
  on?(channel: string, listener: () => void): unknown;
  off?(channel: string, listener: () => void): unknown;
  isOnBatteryPower?(): boolean;
  getSystemIdleState?(threshold: number): string;
}

export interface PetRoamingSignalSourceDeps {
  powerMonitor?: PetRoamingPowerMonitorLike | null;
  readFullscreen?: () => boolean | null;
  readRemoteSession?: () => boolean | null;
  pollMs?: number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  log?: (message: string) => void;
}

export const PET_ROAMING_SIGNAL_POLL_MS = 1000;

/** 测试/主进程注入的真实 powerMonitor 转发（electron 模块缺失时回退 null） */
export function readElectronPowerMonitor(): PetRoamingPowerMonitorLike | null {
  try {
    return typeof powerMonitor !== 'undefined' && powerMonitor
      ? (powerMonitor as unknown as PetRoamingPowerMonitorLike)
      : null;
  } catch {
    return null;
  }
}

export function createPetRoamingSignalSource(
  deps: PetRoamingSignalSourceDeps = {},
): PetRoamingSignalSource {
  let pm: PetRoamingPowerMonitorLike | null =
    deps.powerMonitor !== undefined ? deps.powerMonitor : readElectronPowerMonitor();
  const readFullscreen = deps.readFullscreen ?? (() => readForegroundFullscreen());
  const readRemote = deps.readRemoteSession ?? (() => readRemoteSession());
  const pollMs = Math.max(100, deps.pollMs ?? PET_ROAMING_SIGNAL_POLL_MS);
  const setTimer = deps.setInterval ?? setInterval;
  const clearTimer = deps.clearInterval ?? clearInterval;
  let snapshot: PetRoamingSignalSnapshot = {
    locked: false,
    suspended: false,
    fullscreen: null,
    meeting: false,
    presentation: false,
    onBattery: false,
    remoteSession: null,
  };
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let powerBound = false;
  let powerRetainers = 0;
  const bound: Array<[string, () => void]> = [];

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  const sameSnapshot = (a: PetRoamingSignalSnapshot, b: PetRoamingSignalSnapshot): boolean =>
    a.locked === b.locked && a.suspended === b.suspended && a.fullscreen === b.fullscreen &&
    a.meeting === b.meeting && a.presentation === b.presentation &&
    a.onBattery === b.onBattery && a.remoteSession === b.remoteSession;

  const safeRead = (fn: () => boolean | null): boolean | null => {
    try {
      const value = fn();
      return typeof value === 'boolean' ? value : null;
    } catch {
      return null;
    }
  };

  const channels: Array<[string, () => void]> = [
    ['lock-screen', () => merge({ locked: true })],
    ['unlock-screen', () => merge({ locked: false })],
    ['suspend', () => merge({ suspended: true })],
    ['resume', () => { merge({ suspended: false }); refresh(); }],
    ['on-battery', () => merge({ onBattery: true })],
    ['on-ac', () => merge({ onBattery: false })],
  ];

  function merge(patch: Partial<PetRoamingSignalSnapshot>): void {
    const next = { ...snapshot, ...patch };
    if (sameSnapshot(snapshot, next)) return;
    snapshot = next;
    notify();
  }

  function refresh(): void {
    let locked = snapshot.locked;
    if (typeof pm?.getSystemIdleState === 'function') {
      try {
        locked = pm.getSystemIdleState(1) === 'locked';
      } catch {
        locked = snapshot.locked;
      }
    }
    let onBattery = snapshot.onBattery;
    if (typeof pm?.isOnBatteryPower === 'function') {
      try {
        onBattery = pm.isOnBatteryPower() === true;
      } catch {
        onBattery = snapshot.onBattery;
      }
    }
    const next: PetRoamingSignalSnapshot = {
      ...snapshot,
      locked,
      onBattery,
      fullscreen: safeRead(readFullscreen),
      remoteSession: safeRead(readRemote),
    };
    if (sameSnapshot(snapshot, next)) return;
    snapshot = next;
    notify();
  }

  function attachPower(): void {
    if (powerBound || !pm || typeof pm.on !== 'function') return;
    powerBound = true;
    for (const [channel, listener] of channels) {
      try {
        pm.on(channel, listener);
        bound.push([channel, listener]);
      } catch {
        /* 平台不支持的事件：忽略 */
      }
    }
  }

  function detachPower(): void {
    if (!powerBound) return;
    powerBound = false;
    if (pm && typeof pm.off === 'function') {
      for (const [channel, listener] of bound) {
        try {
          pm.off(channel, listener);
        } catch {
          /* ignore */
        }
      }
    }
    bound.length = 0;
  }

  return {
    read: () => ({ ...snapshot }),
    refresh,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        attachPower();
        if (timer === null) {
          timer = setTimer(() => refresh(), pollMs) as unknown as ReturnType<typeof setInterval>;
        }
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          if (timer !== null) {
            clearTimer(timer as unknown as ReturnType<typeof setInterval>);
            timer = null;
          }
          if (powerRetainers === 0) detachPower();
        }
      };
    },
    retainPowerEvents() {
      powerRetainers += 1;
      attachPower();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        powerRetainers = Math.max(0, powerRetainers - 1);
        if (powerRetainers === 0 && listeners.size === 0) detachPower();
      };
    },
    setExternalSignal(name, active) {
      if (snapshot[name] === active) return;
      merge(name === 'meeting' ? { meeting: active } : { presentation: active });
    },
    setPowerMonitor(next) {
      detachPower();
      pm = next;
      if (listeners.size > 0) attachPower();
    },
    dispose() {
      listeners.clear();
      if (timer !== null) {
        clearTimer(timer as unknown as ReturnType<typeof setInterval>);
        timer = null;
      }
      detachPower();
    },
  };
}
