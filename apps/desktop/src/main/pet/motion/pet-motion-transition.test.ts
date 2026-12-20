import { describe, expect, it, vi } from 'vitest';
import type { Rect } from '../pet-state';
import type { PetManagerDeps } from '../pet-types';
import { createPetMotionControllers } from './pet-motion';
import { PET_MOTION_PRIORITY } from './pet-window-motion-arbiter';
import type { WindowEdgeTransitionEvent } from '../../pet-sit/window-anchor';

const SIZE = { width: 271, height: 480 };
const INITIAL: Rect = { x: 100, y: 700, ...SIZE };
const MONITOR = {
  displayId: 'd1', physicalOrigin: { x: 0, y: 0 }, dipOrigin: { x: 0, y: 0 },
  scaleFactor: 1.5, workAreaDip: { x: 0, y: 0, width: 1920, height: 1200 }, geometryVersion: 1,
};
const INPUT = {
  target: {
    petRectDip: { x: 900, y: 120, ...SIZE },
    edge: 'top' as const, displayId: 'd1', geometryVersion: 1,
  },
  currentDisplayId: 'd1', currentGeometryVersion: 1, monitor: MONITOR, canFade: false,
};
const META = { edge: 'top' as const, anchorGeneration: 1, petWindowGeneration: 1 };

function createHarness() {
  let now = 0;
  let seq = 0;
  let bounds: Rect = { ...INITIAL };
  let destroyed = false;
  let failWrite = false;
  const intervals = new Map<number, () => void>();
  const callbacks: Array<() => void> = [];
  const timeouts = new Map<number, { fn: () => void; at: number }>();
  const writes: Rect[] = [];
  const events: WindowEdgeTransitionEvent[] = [];
  const fades: number[] = [];
  const win = {
    isDestroyed: () => destroyed,
    getBounds: () => ({ ...bounds }),
    setBounds: (next: Rect) => {
      if (failWrite) throw new Error('setBounds-failed');
      bounds = { ...next };
      writes.push({ ...next });
    },
    setPosition: (x: number, y: number) => {
      bounds = { ...bounds, x, y };
      writes.push({ ...bounds });
    },
  };
  const deps = {
    userDataDir: '', boot: null, getMainWindow: () => null,
    getWorkArea: () => MONITOR.workAreaDip,
    getDisplayBounds: () => ({ x: 0, y: 0, width: 1920, height: 1200 }),
    getWindowDisplayId: () => 'd1',
    listWindows: () => [],
    getCursor: () => ({ x: 400, y: 600 }),
    now: () => now,
    setInterval: ((fn: () => void) => {
      const id = ++seq;
      intervals.set(id, fn);
      callbacks.push(fn);
      return id as unknown as ReturnType<typeof setInterval>;
    }) as typeof setInterval,
    clearInterval: ((id: ReturnType<typeof setInterval>) => {
      intervals.delete(id as unknown as number);
    }) as typeof clearInterval,
    setTimeout: ((fn: () => void, delay?: number) => {
      const id = ++seq;
      timeouts.set(id, { fn, at: now + (delay ?? 0) });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout,
    clearTimeout: ((id: ReturnType<typeof setTimeout>) => {
      timeouts.delete(id as unknown as number);
    }) as typeof clearTimeout,
  } as unknown as PetManagerDeps;
  const motion = createPetMotionControllers({
    deps,
    getCursor: () => ({ x: 400, y: 600 }),
    persist: vi.fn(),
    forceInteractive: vi.fn(),
    getFixedSize: () => SIZE,
    onTransitionState: (event) => events.push(event),
    fadeWindow: (_win, opacity) => fades.push(opacity),
  });
  motion.arbiter.setWindow(win, 1);
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timeouts.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at <= now) { timeouts.delete(id); timer.fn(); }
    }
  };
  const tick = () => { for (const fn of [...intervals.values()]) fn(); };
  return {
    motion, win, writes, events, fades, advance, tick,
    bounds: () => ({ ...bounds }),
    intervalCount: () => intervals.size,
    oldTimer: (index: number) => callbacks[index]!,
    setFailWrite: () => { failWrite = true; },
    setDestroyed: () => { destroyed = true; },
  };
}

describe('v7.11 Task 3：转场经统一仲裁的生产装配（TR-3.1/TR-3.2）', () => {
  it('同屏转场：水平到安全点后 reposition 到锚点，经唯一仲裁写窗并在完成后释放', () => {
    const h = createHarness();
    expect(h.motion.startEdgeTransition(h.win, INPUT, META)).toBe(true);
    expect(h.motion.arbiter.activeRequest()).toMatchObject({
      source: 'transition', movementId: expect.stringMatching(/^transition-1-/),
    });
    expect(h.events[0]).toMatchObject({ status: 'transitioning', reason: null, edge: 'top', stepIndex: 0, stepCount: 2 });
    expect(h.intervalCount()).toBe(1);
    for (let i = 0; i < 3; i += 1) { h.advance(50); h.tick(); }
    expect(h.bounds()).toMatchObject({ x: 900, y: 700 });
    expect(h.motion.arbiter.activeRequest()?.source).toBe('transition');
    h.advance(50);
    h.tick();
    expect(h.bounds()).toEqual({ x: 900, y: 120, ...SIZE });
    expect(h.writes.every((w) => w.width === SIZE.width && w.height === SIZE.height)).toBe(true);
    expect(h.motion.transition.isActive()).toBe(false);
    expect(h.motion.arbiter.activeRequest()).toBeNull();
    expect(h.intervalCount()).toBe(0);
    expect(h.events.at(-1)).toMatchObject({ status: 'attached', reason: null, stepIndex: 2, stepCount: 2 });
  });

  it('优先级/抢占：task/roam 不能抢占转场；拖拽/抛掷立即取消并保留 user-takeover', () => {
    const h = createHarness();
    expect(h.motion.startEdgeTransition(h.win, INPUT, META)).toBe(true);
    h.advance(50);
    h.tick();
    const before = h.bounds();
    const oldTimer = h.oldTimer(0);

    expect(h.motion.startRoam(h.win, { movementId: 'roam-x' })).toBe(false);
    const task = h.motion.arbiter.begin({
      movementId: 'task-x', windowGeneration: 1, source: 'task', priority: PET_MOTION_PRIORITY.task,
    });
    expect(task).toMatchObject({ ok: false, reason: 'lower-priority' });
    expect(h.motion.transition.isActive()).toBe(true);

    h.motion.drag.begin(h.win);
    expect(h.motion.arbiter.activeRequest()?.source).toBe('drag');
    expect(h.motion.transition.isActive()).toBe(false);
    expect(h.events.at(-1)).toMatchObject({ status: 'detached', reason: 'user-takeover' });
    expect(h.intervalCount()).toBe(0);
    oldTimer();
    expect(h.bounds()).toEqual(before);
    h.motion.drag.end(null);
    expect(h.motion.arbiter.activeRequest()).toBeNull();

    expect(h.motion.startEdgeTransition(h.win, INPUT, META)).toBe(true);
    h.motion.thrower.start(h.win, { x: 800, y: 0 }, 100);
    expect(h.motion.arbiter.activeRequest()?.source).toBe('throw');
    expect(h.motion.transition.isActive()).toBe(false);
    expect(h.events.at(-1)).toMatchObject({ status: 'detached', reason: 'user-takeover' });
    expect(h.motion.thrower.isThrowing()).toBe(true);
    h.motion.thrower.stop();
    expect(h.intervalCount()).toBe(0);
  });

  it('转场规划取消：目标过期/显示变化/不可达立即安全停止，不获取仲裁不写窗', () => {
    const h = createHarness();
    expect(h.motion.startEdgeTransition(h.win, { ...INPUT, targetExpired: true }, META)).toBe(false);
    expect(h.events.at(-1)).toMatchObject({ status: 'detached', reason: 'target-expired', movementId: null });
    expect(h.motion.startEdgeTransition(h.win, { ...INPUT, currentDisplayId: 'd2' }, META)).toBe(false);
    expect(h.events.at(-1)).toMatchObject({ status: 'detached', reason: 'display-changed' });
    expect(h.motion.startEdgeTransition(h.win, {
      ...INPUT,
      target: { ...INPUT.target, petRectDip: { x: 1800, y: 120, ...SIZE } },
    }, META)).toBe(false);
    expect(h.events.at(-1)).toMatchObject({ status: 'detached', reason: 'transition-unreachable' });
    expect(h.motion.arbiter.activeRequest()).toBeNull();
    expect(h.intervalCount()).toBe(0);
    expect(h.writes).toHaveLength(0);
    expect(h.bounds()).toEqual(INITIAL);

    // 跨屏且允许淡出：短暂淡出后重定位并恢复不透明
    const cross = createHarness();
    expect(cross.motion.startEdgeTransition(cross.win, {
      ...INPUT, currentDisplayId: 'd2', canFade: true,
    }, META)).toBe(true);
    expect(cross.fades).toEqual([0.35]);
    cross.advance(50);
    cross.tick();
    expect(cross.bounds()).toEqual({ x: 900, y: 120, ...SIZE });
    expect(cross.fades).toEqual([0.35, 1]);
    expect(cross.events.at(-1)).toMatchObject({ status: 'attached', reason: null });
    expect(cross.intervalCount()).toBe(0);
  });

  it('窗口代际变化/写窗失败/窗口销毁：停止转场、释放仲裁、清 timer 且旧回调不再写', () => {
    const h = createHarness();
    expect(h.motion.startEdgeTransition(h.win, INPUT, META)).toBe(true);
    h.advance(50);
    h.tick();
    const before = h.bounds();
    const oldTimer = h.oldTimer(0);
    h.motion.arbiter.setWindow(h.win, 2);
    expect(h.motion.transition.isActive()).toBe(false);
    expect(h.events.at(-1)).toMatchObject({ status: 'detached', reason: 'window-generation-change' });
    expect(h.motion.arbiter.activeRequest()).toBeNull();
    expect(h.intervalCount()).toBe(0);
    oldTimer();
    expect(h.bounds()).toEqual(before);

    const fail = createHarness();
    fail.setFailWrite();
    expect(fail.motion.startEdgeTransition(fail.win, INPUT, META)).toBe(true);
    fail.advance(50);
    fail.tick();
    expect(fail.motion.transition.isActive()).toBe(false);
    expect(fail.events.at(-1)).toMatchObject({ status: 'detached', reason: 'write-failed' });
    expect(fail.motion.arbiter.activeRequest()).toBeNull();
    expect(fail.intervalCount()).toBe(0);

    const closed = createHarness();
    expect(closed.motion.startEdgeTransition(closed.win, INPUT, META)).toBe(true);
    closed.setDestroyed();
    closed.advance(50);
    closed.tick();
    expect(closed.motion.transition.isActive()).toBe(false);
    expect(closed.events.at(-1)).toMatchObject({ status: 'detached', reason: 'window-closed' });
    expect(closed.intervalCount()).toBe(0);
  });
});
