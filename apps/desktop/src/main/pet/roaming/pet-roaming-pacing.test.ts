import { describe, expect, it } from 'vitest';
import type { PetRoamingSignalSnapshot } from '@wbfm/shared/pet';
import type { RoamState } from '../motion/pet-roaming';
import type { PetRoamingSignalSource } from './pet-roaming-signals';
import { PetRoamingPacing, ROAMING_REST_AFTER_RETURN_MS } from './pet-roaming-pacing';
import { PetRoamingSupervisor } from './pet-roaming-supervisor';

const GRACE = 3000;

function createClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  return {
    now: () => now,
    setTimeout: (fn: () => void, delay?: number) => {
      const id = ++seq;
      timers.set(id, { fn, at: now + (delay ?? 0) });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (id: ReturnType<typeof setTimeout>) => { timers.delete(id as unknown as number); },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) break;
        timers.delete(id);
        timer.fn();
      }
    },
  };
}

function createHarness() {
  const clock = createClock();
  const calls: string[] = [];
  let state: RoamState = 'idle';
  let stopReason: string | null = null;
  const host = {
    isOpen: () => true,
    getRoamState: () => state,
    getRoamStopReason: () => stopReason,
    startRoam: () => {
      calls.push('start');
      if (state === 'moving') return false;
      state = 'moving';
      stopReason = null;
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
    stopRoam: (reason: string) => { calls.push(`stop:${reason}`); state = 'stopped'; },
    returnRoamHome: () => false,
  };
  let snapshot: PetRoamingSignalSnapshot = {
    locked: false, suspended: false, fullscreen: false, meeting: false,
    presentation: false, onBattery: false, remoteSession: false,
  };
  const signals: PetRoamingSignalSource = {
    read: () => ({ ...snapshot }),
    refresh: () => undefined,
    subscribe: () => () => undefined,
    setExternalSignal: (name, active) => { snapshot = { ...snapshot, [name]: active }; },
    setPowerMonitor: () => undefined,
    dispose: () => undefined,
  };
  const supervisor = new PetRoamingSupervisor({
    host, signals, now: clock.now, graceMs: GRACE,
    setTimeout: clock.setTimeout as unknown as typeof setTimeout,
    clearTimeout: clock.clearTimeout as unknown as typeof clearTimeout,
  });
  supervisor.reportConfig({ enabled: true, scope: 'current-display', pausePolicy: 'conservative' });
  return {
    clock, calls, supervisor,
    finishReturned: () => { state = 'idle'; stopReason = 'returned'; },
    setState: (next: RoamState) => { state = next; },
  };
}

describe('v7.13 漫游节奏（归位休息 + 交互暂缓）', () => {
  it('自然归位后先休息 120s 再按宽限重启；requestStartNow 可立即出门', () => {
    const h = createHarness();
    expect(h.calls).toEqual(['start']);
    h.finishReturned();
    h.supervisor.sync('roam-state');
    h.clock.advance(ROAMING_REST_AFTER_RETURN_MS - 1);
    expect(h.calls).toEqual(['start']);
    h.clock.advance(1);
    expect(h.calls).toEqual(['start']);
    h.clock.advance(GRACE);
    expect(h.calls).toEqual(['start', 'start']);

    h.finishReturned();
    h.supervisor.sync('roam-state');
    h.clock.advance(1000);
    expect(h.supervisor.requestStartNow()).toBe(true);
    expect(h.calls).toEqual(['start', 'start', 'start']);
  });

  it('点击/征询 hold 会立即暂停窗移，到点后再经宽限恢复；提前解除同样生效', () => {
    const h = createHarness();
    expect(h.calls).toEqual(['start']);
    h.supervisor.setInteractionHold(5000);
    expect(h.calls).toEqual(['start', 'pause:busy']);
    expect(h.supervisor.isPaused()).toBe(true);
    h.clock.advance(4999);
    expect(h.calls).toEqual(['start', 'pause:busy']);
    h.clock.advance(1);
    h.clock.advance(GRACE);
    expect(h.calls).toEqual(['start', 'pause:busy', 'resume']);

    h.supervisor.setInteractionHold(20_000);
    expect(h.calls.at(-1)).toBe('pause:busy');
    h.supervisor.setInteractionHold(0);
    h.clock.advance(GRACE);
    expect(h.calls.at(-1)).toBe('resume');
  });

  it('Pacing 对 hold 时长做上限钳制与非法值忽略', () => {
    let now = 100;
    const pacing = new PetRoamingPacing(() => now);
    expect(pacing.holdFor(Number.NaN)).toBe(0);
    expect(pacing.holdRemainingMs).toBe(0);
    expect(pacing.holdFor(999_999)).toBe(30_000);
    now += 1000;
    expect(pacing.holdRemainingMs).toBe(29_000);
    pacing.reset();
    expect(pacing.holdRemainingMs).toBe(0);
  });
});
