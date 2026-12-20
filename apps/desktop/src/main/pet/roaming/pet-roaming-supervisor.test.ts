import { describe, expect, it, vi } from 'vitest';
import {
  PET_ROAMING_RESUME_GRACE_MS,
  type PetRoamingSignalSnapshot,
} from '@wbfm/shared/pet';
import type { RoamState } from '../motion/pet-roaming';
import { PetRoamingSupervisor } from './pet-roaming-supervisor';
import type { PetRoamingSignalSource } from './pet-roaming-signals';

function createClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  return {
    now: () => now,
    setTimeout: vi.fn((fn: () => void, delay?: number) => {
      const id = ++seq;
      timers.set(id, { fn, at: now + (delay ?? 0) });
      return id as unknown as ReturnType<typeof setTimeout>;
    }),
    clearTimeout: vi.fn((id: ReturnType<typeof setTimeout>) => {
      timers.delete(id as unknown as number);
    }),
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) break;
        timers.delete(id);
        timer.fn();
      }
    },
    pending: () => timers.size,
  };
}

function createHarness(initialSignals: Partial<PetRoamingSignalSnapshot> = {}) {
  const clock = createClock();
  const calls: string[] = [];
  let open = true;
  let busy = false;
  let state: RoamState = 'idle';
  const host = {
    isOpen: () => open,
    getRoamState: () => state,
    startRoam: () => {
      if (busy) return false;
      calls.push('start');
      if (state === 'moving' || state === 'paused') return false;
      state = 'moving';
      return true;
    },
    pauseRoam: (reason: string) => {
      calls.push(`pause:${reason}`);
      if (state !== 'moving' && state !== 'dwelling' && state !== 'paused') return false;
      state = 'paused';
      return true;
    },
    resumeRoam: () => {
      calls.push('resume');
      if (state !== 'paused') return false;
      state = 'moving';
      return true;
    },
    stopRoam: (reason: string) => {
      calls.push(`stop:${reason}`);
      state = 'stopped';
    },
    returnRoamHome: () => {
      calls.push('return-home');
      if (state !== 'moving' && state !== 'dwelling' && state !== 'paused') return false;
      state = 'returning';
      return true;
    },
    cancelDirective: () => { calls.push('cancel-directive'); },
  };
  let snapshot: PetRoamingSignalSnapshot = {
    locked: false, suspended: false, fullscreen: false, meeting: false,
    presentation: false, onBattery: false, remoteSession: false, ...initialSignals,
  };
  const listeners = new Set<() => void>();
  const signals: PetRoamingSignalSource = {
    read: () => ({ ...snapshot }),
    refresh: () => undefined,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setExternalSignal: (name, active) => {
      if (snapshot[name] === active) return;
      snapshot = { ...snapshot, [name]: active };
      for (const listener of [...listeners]) listener();
    },
    setPowerMonitor: () => undefined,
    dispose: () => listeners.clear(),
  };
  const supervisor = new PetRoamingSupervisor({
    host, signals, now: clock.now,
    setTimeout: clock.setTimeout as unknown as typeof setTimeout,
    clearTimeout: clock.clearTimeout as unknown as typeof clearTimeout,
  });
  const fire = (patch: Partial<PetRoamingSignalSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of [...listeners]) listener();
  };
  const setState = (next: RoamState) => { state = next; };
  const config = (enabled: boolean, pausePolicy: 'conservative' | 'standard' = 'conservative') =>
    supervisor.reportConfig({ enabled, scope: 'current-display', pausePolicy });
  return {
    clock, calls, host, supervisor, fire, setState, config, listeners,
    open: () => open, setOpen: (v: boolean) => { open = v; }, setBusy: (v: boolean) => { busy = v; },
  };
}

describe('v7.8 Task 6 漫游主管（TR-6.1/6.2/6.3）', () => {
  it('默认关闭：开窗/广播无效配置都不启动；开启/重复广播/关闭/再开启一致', () => {
    const h = createHarness();
    h.supervisor.onWindowAttached();
    expect(h.supervisor.isAvailable()).toBe(false);
    expect(h.calls).toEqual([]);
    expect(h.listeners.size).toBe(0);
    expect(h.supervisor.reportConfig({ enabled: 'yes', scope: 'current-display', pausePolicy: 'conservative' })).toBe(false);
    expect(h.calls).toEqual([]);
    h.supervisor.setRendererReady(true);

    expect(h.config(true)).toBe(true);
    expect(h.calls).toEqual(['start']);
    expect(h.supervisor.isAvailable()).toBe(true);
    // 广播同一配置幂等：不重复启动
    h.config(true);
    expect(h.calls).toEqual(['start']);

    h.config(false);
    expect(h.calls).toEqual(['start', 'stop:disabled']);
    expect(h.supervisor.isAvailable()).toBe(false);
    h.config(true);
    expect(h.calls).toEqual(['start', 'stop:disabled', 'start']);
    expect(h.supervisor.getConfig()).toMatchObject({ enabled: true, scope: 'current-display', pausePolicy: 'conservative' });
  });

  it('每种阻塞信号都会暂停当前漫游并保持阻塞；条件解除后须连续 3s 宽限才恢复', () => {
    const h = createHarness();
    h.config(true);
    expect(h.calls).toEqual(['start']);

    for (const [key, reason] of [
      ['locked', 'locked'], ['suspended', 'suspended'], ['fullscreen', 'fullscreen'],
      ['meeting', 'meeting'], ['presentation', 'presentation'], ['onBattery', 'battery'],
      ['remoteSession', 'remote-session'],
    ] as const) {
      h.setState('moving');
      h.calls.length = 0;
      h.fire({ [key]: key === 'fullscreen' ? true : true });
      expect(h.calls).toEqual([`pause:${reason}`]);
      expect(h.supervisor.isPaused()).toBe(true);
      // 阻塞期间推进很久也不恢复
      h.clock.advance(PET_ROAMING_RESUME_GRACE_MS * 3);
      expect(h.calls).toEqual([`pause:${reason}`]);
      // 解除阻塞后进入宽限，不能立刻恢复
      h.fire({ [key]: key === 'fullscreen' ? false : false });
      expect(h.calls).toEqual([`pause:${reason}`]);
      h.clock.advance(PET_ROAMING_RESUME_GRACE_MS - 1);
      expect(h.calls).toEqual([`pause:${reason}`]);
      h.clock.advance(1);
      expect(h.calls).toEqual([`pause:${reason}`, 'resume']);
      expect(h.supervisor.isPaused()).toBe(false);
    }
  });

  it('宽限期间再次锁屏会重置；锁屏解除后仍不会在锁屏/全屏中突然恢复', () => {
    const h = createHarness();
    h.config(true);
    h.fire({ locked: true });
    expect(h.calls.at(-1)).toBe('pause:locked');
    h.fire({ locked: false });
    h.clock.advance(2000);
    h.fire({ locked: true });
    h.clock.advance(5000);
    expect(h.calls.filter((c) => c === 'resume')).toHaveLength(0);
    h.fire({ locked: false });
    h.clock.advance(PET_ROAMING_RESUME_GRACE_MS - 1);
    expect(h.calls.filter((c) => c === 'resume')).toHaveLength(0);
    h.clock.advance(1);
    expect(h.calls.filter((c) => c === 'resume')).toHaveLength(1);
  });

  it('未识别全屏：conservative 暂停，standard 允许移动；策略切换当场生效并需宽限恢复', () => {
    const h = createHarness({ fullscreen: null });
    h.config(true, 'standard');
    expect(h.calls).toEqual(['start']);
    h.config(true, 'conservative');
    expect(h.calls).toEqual(['start', 'pause:fullscreen-unknown']);
    expect(h.supervisor.getSnapshot().reasons).toContain('fullscreen-unknown');
    h.config(true, 'standard');
    expect(h.calls.filter((c) => c === 'resume')).toHaveLength(0);
    h.clock.advance(PET_ROAMING_RESUME_GRACE_MS);
    expect(h.calls.at(-1)).toBe('resume');
  });

  it('托盘暂停/恢复：手动暂停立即停步，恢复需宽限；回到原位/急停后保持暂停且不自动重启', () => {
    const h = createHarness();
    h.config(true);
    expect(h.supervisor.canReturnHome()).toBe(true);
    expect(h.supervisor.toggleRoamPause()).toBe(true);
    expect(h.calls).toEqual(['start', 'pause:manual']);
    expect(h.supervisor.isPaused()).toBe(true);
    expect(h.supervisor.toggleRoamPause()).toBe(true);
    h.clock.advance(PET_ROAMING_RESUME_GRACE_MS - 1);
    expect(h.calls.at(-1)).toBe('pause:manual');
    h.clock.advance(1);
    expect(h.calls.at(-1)).toBe('resume');

    // 回到原位：进入 returning，随后 idle；保持手动暂停
    expect(h.supervisor.returnHome()).toBe(true);
    expect(h.calls.at(-1)).toBe('return-home');
    expect(h.supervisor.isPaused()).toBe(true);
    h.setState('idle');
    h.fire({ meeting: false });
    expect(h.calls.filter((c) => c === 'start').length).toBe(1);
    // 解除暂停后再次启动需宽限
    h.supervisor.toggleRoamPause();
    h.clock.advance(PET_ROAMING_RESUME_GRACE_MS);
    expect(h.calls.filter((c) => c === 'start').length).toBe(2);

    // 急停：取消表演 + 停止 roam，保持暂停
    h.supervisor.emergencyStop();
    expect(h.calls.slice(-2)).toEqual(['cancel-directive', 'stop:emergency']);
    expect(h.supervisor.isPaused()).toBe(true);
    h.fire({ locked: false });
    expect(h.calls.at(-1)).toBe('stop:emergency');
  });

  it('窗口关闭/重开：关闭停止并解绑信号；重开按已开启配置自动恢复', () => {
    const h = createHarness();
    h.config(true);
    expect(h.listeners.size).toBe(1);
    h.supervisor.onWindowClosed();
    expect(h.listeners.size).toBe(0);
    expect(h.calls.at(-1)).toBe('stop:window-closed');
    h.setOpen(false);
    h.supervisor.sync('probe');
    h.setOpen(true);
    h.setState('stopped');
    h.supervisor.onWindowAttached();
    expect(h.calls.at(-1)).not.toBe('start');
    h.supervisor.setRendererReady(true);
    expect(h.calls.at(-1)).toBe('start');
    expect(h.listeners.size).toBe(1);
  });

  it('被抢占/自然停止后重新排队并经宽限重启；拖拽占用失败会重试；急停不自动重启', () => {
    const h = createHarness();
    h.config(true);
    expect(h.calls).toEqual(['start']);
    h.setState('stopped');
    h.supervisor.sync('roam-state');
    h.clock.advance(PET_ROAMING_RESUME_GRACE_MS - 1);
    expect(h.calls).toEqual(['start']);
    h.setBusy(true);
    h.clock.advance(1);
    expect(h.calls).toEqual(['start']);
    h.setBusy(false);
    h.clock.advance(PET_ROAMING_RESUME_GRACE_MS);
    expect(h.calls).toEqual(['start', 'start']);
    expect(h.host.getRoamState()).toBe('moving');
    h.supervisor.emergencyStop();
    h.clock.advance(PET_ROAMING_RESUME_GRACE_MS * 2);
    expect(h.calls.filter((c) => c === 'start')).toHaveLength(2);
  });

  it('渲染层未就绪不启动/暂停漫游，就绪后直接启动或恢复', () => {
    const h = createHarness(); h.supervisor.onWindowAttached(); h.config(true); expect(h.calls).toEqual([]);
    h.supervisor.setRendererReady(true); expect(h.calls).toEqual(['start']);
    h.setState('moving'); h.supervisor.setRendererReady(false); expect(h.calls).toEqual(['start', 'pause:busy']);
    h.supervisor.setRendererReady(true); expect(h.calls).toEqual(['start', 'pause:busy', 'resume']);
    expect(h.supervisor.getSnapshot().reasons).not.toContain('busy'); });

  it('渲染层步态让位（busy）暂停窗移，解除后经宽限恢复；未开启/重复上报幂等', () => {
    const h = createHarness();
    h.supervisor.setRendererBlocked(true);
    h.config(true);
    expect(h.calls).toEqual([]);
    h.supervisor.setRendererBlocked(false);
    h.clock.advance(PET_ROAMING_RESUME_GRACE_MS);
    expect(h.calls).toEqual(['start']);
    h.setState('moving');
    h.supervisor.setRendererBlocked(true);
    expect(h.calls).toEqual(['start', 'pause:busy']);
    expect(h.supervisor.isPaused()).toBe(true);
    expect(h.supervisor.getSnapshot().reasons).toContain('busy');
    h.supervisor.setRendererBlocked(true);
    h.clock.advance(PET_ROAMING_RESUME_GRACE_MS * 2);
    expect(h.calls).toEqual(['start', 'pause:busy']);
    h.supervisor.setRendererBlocked(false);
    h.clock.advance(PET_ROAMING_RESUME_GRACE_MS - 1);
    expect(h.calls.at(-1)).toBe('pause:busy');
    h.clock.advance(1);
    expect(h.calls.at(-1)).toBe('resume');
    expect(h.supervisor.getSnapshot().reasons).not.toContain('busy');
  });
});
