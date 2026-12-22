import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import {
  PET_APPROACH_EVENT_CHANNEL, type PetApproachEvent, type PetRoamingSignalSnapshot,
} from '@wbfm/shared/pet';
import type { PetRoamingSignalSource } from '../../roaming/pet-roaming-signals';
import type { TargetHighlightState } from '../target-highlight-contract';
import type { TargetHighlightOverlay } from '../target-highlight-overlay';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn() } }));

import { PetManager } from '../../pet-manager';
import { createFakeMain, createFakePetWindow } from '../../pet-test-fixtures';

const boundsDip = { x: 0, y: 0, width: 1920, height: 1080 };
const geometry: DisplayGeometrySnapshot = {
  geometryVersion: 2, observedAt: 1,
  displays: [{
    displayId: '1', geometryVersion: 2, scaleFactor: 1, isPrimary: true,
    boundsPhysical: boundsDip, workAreaPhysical: { x: 0, y: 0, width: 1920, height: 1040 },
    boundsDip, observedAt: 1,
  }],
};
const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
const target: SpatialTarget = {
  targetId: 't1', observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 0,
  },
  approachAnchor: null, observedAt: 0, expiresAt: 30_000,
};

function createClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number; every?: number }>();
  const setIntervalFake = vi.fn((fn: () => void, every?: number) => {
    const id = ++seq;
    timers.set(id, { fn, at: now + (every ?? 0), every: Math.max(1, every ?? 1) });
    return id as unknown as ReturnType<typeof setInterval>;
  });
  const clearIntervalFake = vi.fn((id: ReturnType<typeof setInterval>) => { timers.delete(id as unknown as number); });
  const setTimeoutFake = vi.fn((fn: () => void, delay?: number) => {
    const id = ++seq;
    timers.set(id, { fn, at: now + (delay ?? 0) });
    return id as unknown as ReturnType<typeof setTimeout>;
  });
  const clearTimeoutFake = vi.fn((id: ReturnType<typeof setTimeout>) => { timers.delete(id as unknown as number); });
  const advance = (ms: number) => {
    const end = now + ms;
    for (let guard = 0; guard < 100_000; guard += 1) {
      let nextId: number | null = null;
      let nextAt = Infinity;
      for (const [id, timer] of timers) {
        if (timer.at <= end && timer.at < nextAt) { nextAt = timer.at; nextId = id; }
      }
      if (nextId === null) break;
      const timer = timers.get(nextId)!;
      now = Math.max(now, timer.at);
      if (timer.every) timer.at += timer.every;
      else timers.delete(nextId);
      timer.fn();
    }
    now = end;
  };
  return {
    now: () => now, advance,
    setInterval: setIntervalFake as unknown as typeof setInterval,
    clearInterval: clearIntervalFake as unknown as typeof clearInterval,
    setTimeout: setTimeoutFake as unknown as typeof setTimeout,
    clearTimeout: clearTimeoutFake as unknown as typeof clearTimeout,
  };
}

function createOverlaySpy() {
  const updates: Array<TargetHighlightState | null> = [];
  const calls = { clear: 0, close: 0 };
  let visible = false;
  let failUpdate = false;
  const overlay: TargetHighlightOverlay = {
    update(state) {
      updates.push(state);
      if (failUpdate) throw new Error('overlay update failed');
      visible = state !== null;
      return true;
    },
    clear() { calls.clear += 1; visible = false; },
    close() { calls.close += 1; visible = false; },
    isVisible: () => visible,
  };
  return { overlay, updates, calls, isVisible: () => visible, setFailUpdate: (v: boolean) => { failUpdate = v; } };
}

function candidate(id: string, labelSummary: string, x: number) {
  return {
    candidateId: id, labelSummary, confidence: 0.4,
    target: {
      ...target, targetId: `t-${id}`, verificationState: 'needs_confirmation' as const, actionable: false,
      confidence: 0.4, expiresAt: 20_000,
      providerIdentity: { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: `window/${id}` },
      targetRect: {
        space: 'dipGlobal' as const, x, y: 320, width: 80, height: 40,
        displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 0,
      },
    },
  };
}

describe('v7.9 Task 6 PetManager approach 事件 → 桌面目标框旁路', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-overlay-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.clearAllMocks(); });

  function createManager(overlay: TargetHighlightOverlay) {
    const clock = createClock();
    const main = createFakeMain();
    const windows: Array<{
      win: ReturnType<typeof createFakePetWindow>['win'];
      wc: ReturnType<typeof createFakePetWindow>['wc'];
      state: { x: number; y: number; width: number; height: number };
    }> = [];
    const createWindow = vi.fn(() => {
      const base = createFakePetWindow();
      const state = { x: 100, y: 400, width: 320, height: 480 };
      base.win.getBounds = vi.fn(() => ({ ...state }));
      base.win.setBounds = vi.fn((next: typeof state) => { Object.assign(state, next); });
      base.win.setPosition = vi.fn((x: number, y: number) => { state.x = x; state.y = y; });
      windows.push({ win: base.win, wc: base.wc, state });
      return base.win;
    });
    const snapshot: PetRoamingSignalSnapshot = {
      locked: false, suspended: false, fullscreen: false, meeting: false,
      presentation: false, onBattery: false, remoteSession: false,
    };
    const signals: PetRoamingSignalSource = {
      read: () => ({ ...snapshot }), refresh: () => undefined,
      subscribe: () => () => undefined,
      setExternalSignal: () => undefined, setPowerMonitor: () => undefined,
      dispose: () => undefined,
    };
    let geometryReader: () => DisplayGeometrySnapshot = () => geometry;
    const manager = new PetManager({
      userDataDir: dir, boot: null, getMainWindow: () => main, createWindow,
      getCursor: () => ({ x: 0, y: 0 }), getWorkArea: () => workArea,
      getDisplayBounds: () => workArea, getDisplayGeometry: () => geometryReader(),
      getWindowDisplayId: () => '1', listWindows: () => [], showContextMenu: () => undefined,
      roamingSignals: signals, now: clock.now, setInterval: clock.setInterval,
      clearInterval: clock.clearInterval, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      targetHighlightOverlay: overlay,
    });
    return { manager, clock, windows, setGeometry: (fn: () => DisplayGeometrySnapshot) => { geometryReader = fn; } };
  }

  function eventsOf(wc: { send: (channel: string, ...args: unknown[]) => unknown }): PetApproachEvent[] {
    return (wc.send as unknown as ReturnType<typeof vi.fn>).mock.calls
      .filter(([channel]) => channel === PET_APPROACH_EVENT_CHANNEL)
      .map(([, event]) => event as PetApproachEvent);
  }

  it('looking 显示、approaching 清除、真实到达 indicating 再显示；事件载荷不变', async () => {
    const spy = createOverlaySpy();
    const { manager, clock, windows } = createManager(spy.overlay);
    await manager.open('haru');
    expect(spy.updates).toHaveLength(0);

    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: false })).toBe(true);
    const expected = {
      displayBoundsDip: boundsDip,
      targetRectDip: { x: 600, y: 300, width: 120, height: 80 },
      tone: 'default',
    };
    expect(spy.updates.at(-1)).toEqual(expected);
    expect(spy.isVisible()).toBe(true);
    expect(manager.getApproachEvent()?.snapshot.phase).toBe('looking');
    expect(Object.keys(eventsOf(windows[0]!.wc).at(-1)!).sort())
      .toEqual(['decision', 'display', 'generation', 'geometryVersion', 'origin', 'snapshot', 'windowGeneration']);

    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: true })).toBe(true);
    expect(spy.updates.at(-1)).toBeNull();
    expect(spy.isVisible()).toBe(false);
    clock.advance(9_000);
    expect(windows[0]!.state).toMatchObject({ x: 500, y: 528 });
    expect(eventsOf(windows[0]!.wc).at(-1)!.snapshot.phase).toBe('indicating');
    expect(spy.updates.at(-1)).toEqual(expected);
    expect(Object.keys(spy.updates.at(-1)!).sort()).toEqual(['displayBoundsDip', 'targetRectDip', 'tone']);
    expect(JSON.stringify(spy.updates.at(-1))).not.toContain('0xA');
  });

  it('多义候选使用 uncertain 且不透传标签；clear/取消/窗口关闭 clear，退出 close', async () => {
    const spy = createOverlaySpy();
    const { manager, windows } = createManager(spy.overlay);
    await manager.open('haru');
    expect(manager.setApproachTarget({
      action: 'set', target, roamingAllowed: false,
      candidates: [candidate('c1', 'SECRET_LABEL_A', 700), candidate('c2', 'SECRET_LABEL_B', 800)],
    })).toBe(true);
    expect(spy.updates.at(-1)).toMatchObject({ tone: 'uncertain' });
    expect(JSON.stringify(spy.updates.at(-1))).not.toContain('SECRET_LABEL');
    expect(eventsOf(windows[0]!.wc).at(-1)?.candidates).toHaveLength(2);

    expect(manager.setApproachTarget({ action: 'clear' })).toBe(true);
    expect(spy.updates.at(-1)).toBeNull();
    expect(spy.isVisible()).toBe(false);

    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: false })).toBe(true);
    expect(spy.isVisible()).toBe(true);
    expect(manager.controlApproach({ action: 'cancel', reason: 'user-cancelled' })).toBe(true);
    expect(spy.updates.at(-1)).toBeNull();

    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: false })).toBe(true);
    expect(spy.isVisible()).toBe(true);
    await manager.close();
    expect(spy.calls.clear).toBeGreaterThanOrEqual(1);
    expect(spy.isVisible()).toBe(false);

    await manager.open('haru');
    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: false })).toBe(true);
    expect(spy.isVisible()).toBe(true);
    manager.prepareQuit();
    expect(spy.calls.close).toBe(1);
    expect(spy.isVisible()).toBe(false);
  });

  it('几何变化清除目标框；overlay 抛错不阻断 approach 事件与移动指示', async () => {
    const spy = createOverlaySpy();
    const { manager, clock, windows, setGeometry } = createManager(spy.overlay);
    let onChange: (() => void) | null = null;
    manager.setDisplayGeometrySubscriber((listener) => {
      onChange = listener;
      return () => undefined;
    });
    await manager.open('haru');
    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: false })).toBe(true);
    expect(spy.isVisible()).toBe(true);
    expect(onChange).not.toBeNull();
    onChange!();
    expect(spy.isVisible()).toBe(false);
    expect(spy.calls.clear).toBeGreaterThanOrEqual(1);
    setGeometry(() => geometry);

    spy.setFailUpdate(true);
    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: true })).toBe(true);
    clock.advance(9_000);
    expect(windows[0]!.state).toMatchObject({ x: 500, y: 528 });
    const last = eventsOf(windows[0]!.wc).at(-1)!;
    expect(last.snapshot.phase).toBe('indicating');
    expect(last.snapshot.indication).toMatchObject({ targetId: 't1', observationGeneration: 4 });
  });
});
