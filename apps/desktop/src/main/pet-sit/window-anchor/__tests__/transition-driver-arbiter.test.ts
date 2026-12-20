import { describe, expect, it } from 'vitest';
import { PET_MOTION_PRIORITY, PetWindowMotionArbiter } from '../../../pet/motion/pet-window-motion-arbiter';
import {
  WindowEdgeTransitionDriver, mapMotionStopToAnchorReason,
} from '../transition-driver';
import type { WindowEdgeTransitionEvent } from '../transition-events';
import { planWindowEdgeTransition } from '../transition';
import type { DipRect } from '../../window-anchor-types';

function setup() {
  let now = 0;
  let bounds: DipRect = { x: 100, y: 700, width: 270, height: 480 };
  let destroyed = false;
  let failWrite = false;
  const timers = new Map<number, () => void>();
  let timerSeq = 0;
  const callbacks: Array<() => void> = [];
  let seq = 0;
  const win = {
    isDestroyed: () => destroyed,
    getBounds: () => ({ ...bounds }),
    setBounds: (next: DipRect) => {
      if (failWrite) throw new Error('write failed');
      bounds = { ...next };
    },
  };
  const arbiter = new PetWindowMotionArbiter({
    getFixedSize: () => ({ width: 270, height: 480 }),
    getWorkArea: () => ({ x: 0, y: 0, width: 1920, height: 1200 }),
    now: () => now,
    minIntervalMs: 0,
    log: () => undefined,
  });
  arbiter.setWindow(win as never, 1);
  const events: WindowEdgeTransitionEvent[] = [];
  const driverHolder: { current: WindowEdgeTransitionDriver | null } = { current: null };
  const beginTransition = (): string | null => {
    const id = `transition-1-${++seq}`;
    const result = arbiter.begin({
      movementId: id, windowGeneration: arbiter.currentWindowGeneration(),
      source: 'transition', priority: PET_MOTION_PRIORITY.transition,
    }, { onStop: (reason) => { driverHolder.current?.stop(mapMotionStopToAnchorReason(reason)); } });
    return result.ok ? id : null;
  };
  const driver = new WindowEdgeTransitionDriver({
    beginMotion: () => beginTransition(),
    endMotion: (id) => { arbiter.release(id); },
    applyBounds: (w, id, b) => arbiter.writeBounds(w as never, id, b),
    getPetWindowGeneration: () => arbiter.currentWindowGeneration(),
    now: () => now,
    setInterval: ((fn: () => void) => {
      const id = ++timerSeq;
      timers.set(id, fn);
      callbacks.push(fn);
      return id as unknown as ReturnType<typeof setInterval>;
    }) as typeof setInterval,
    clearInterval: ((id: ReturnType<typeof setInterval>) => {
      timers.delete(id as unknown as number);
    }) as typeof clearInterval,
    intervalMs: 50,
    maxSpeedDipPerSec: 1000,
    onStateChange: (event) => events.push(event),
  });
  driverHolder.current = driver;
  const plan = planWindowEdgeTransition({
    currentBounds: bounds,
    petSize: { width: 270, height: 480 },
    target: {
      petRectDip: { x: 900, y: 120, width: 270, height: 480 },
      edge: 'top', displayId: 'd1', geometryVersion: 1,
    },
    currentDisplayId: 'd1', currentGeometryVersion: 1,
    monitor: {
      displayId: 'd1', physicalOrigin: { x: 0, y: 0 }, dipOrigin: { x: 0, y: 0 },
      scaleFactor: 1.5, workAreaDip: { x: 0, y: 0, width: 1920, height: 1200 }, geometryVersion: 1,
    },
  });
  return {
    arbiter, win, driver, plan, timers, callbacks, events,
    bounds: () => ({ ...bounds }),
    advance: (ms: number) => { now += ms; },
    tick: () => { for (const fn of [...timers.values()]) fn(); },
    setDestroyed: () => { destroyed = true; },
    setFailWrite: () => { failWrite = true; },
    oldTimer: (index: number) => callbacks[index]!,
  };
}

const META = { edge: 'top' as const, anchorGeneration: 1, petWindowGeneration: 1 };

describe('v7.11 Task 3：转场接入统一移动仲裁与用户接管（TR-3.1/TR-3.2）', () => {
  it('转场经唯一仲裁写入：水平步进后 reposition 到锚点；完成释放仲裁并广播 attached', () => {
    const h = setup();
    expect(h.driver.start(h.win, h.plan, META)).toBe(true);
    expect(h.arbiter.activeRequest()?.source).toBe('transition');
    expect(h.events[0]).toMatchObject({ status: 'transitioning', reason: null, stepIndex: 0 });
    // 1000 DIP/s × 50ms = 50 DIP/step；800 DIP 水平需要 16 步
    for (let i = 0; i < 16; i += 1) {
      h.advance(50);
      h.tick();
    }
    expect(h.bounds().x).toBe(900);
    expect(h.bounds().y).toBe(700);
    expect(h.arbiter.activeRequest()?.source).toBe('transition');
    h.advance(50);
    h.tick();
    expect(h.bounds()).toEqual({ x: 900, y: 120, width: 270, height: 480 });
    expect(h.driver.isActive()).toBe(false);
    expect(h.arbiter.activeRequest()).toBeNull();
    expect(h.timers.size).toBe(0);
    expect(h.events.at(-1)).toMatchObject({ status: 'attached', reason: null, stepIndex: 2 });
  });

  it('优先级：drag/throw 抢占转场；task/roam 不能抢占；旧 timer 迟到不写不残留', () => {
    const h = setup();
    expect(h.driver.start(h.win, h.plan, META)).toBe(true);
    h.advance(50);
    h.tick();
    const oldTimer = h.oldTimer(0);
    const before = h.bounds();

    // task(40)/roam(20) 低优先级不能抢占 transition(50)
    const lowTask = h.arbiter.begin({
      movementId: 'task-1', windowGeneration: 1, source: 'task', priority: PET_MOTION_PRIORITY.task,
    });
    expect(lowTask.ok).toBe(false);
    const lowRoam = h.arbiter.begin({
      movementId: 'roam-1', windowGeneration: 1, source: 'roam', priority: PET_MOTION_PRIORITY.roam,
    });
    expect(lowRoam.ok).toBe(false);
    expect(h.driver.isActive()).toBe(true);

    // drag(100) 抢占：driver onStop 立即取消、清 timer、释放
    const drag = h.arbiter.begin({
      movementId: 'drag-1', windowGeneration: 1, source: 'drag', priority: PET_MOTION_PRIORITY.drag,
    });
    expect(drag.ok).toBe(true);
    expect(h.driver.isActive()).toBe(false);
    expect(h.timers.size).toBe(0);
    expect(h.events.at(-1)).toMatchObject({ status: 'detached', reason: 'user-takeover' });
    const afterPreempt = h.bounds();
    expect(afterPreempt).toEqual(before);
    oldTimer();
    expect(h.bounds()).toEqual(afterPreempt);
    h.arbiter.release('drag-1');

    // throw(80) 也能抢占转场
    expect(h.driver.start(h.win, h.plan, META)).toBe(true);
    const throwReq = h.arbiter.begin({
      movementId: 'throw-1', windowGeneration: 1, source: 'throw', priority: PET_MOTION_PRIORITY.throw,
    });
    expect(throwReq.ok).toBe(true);
    expect(h.driver.isActive()).toBe(false);
    h.arbiter.release('throw-1');
  });

  it('窗口代际变化/目标过期/写失败：取消或停止后不写窗、不残留 timer', () => {
    const h = setup();
    expect(h.driver.start(h.win, h.plan, META)).toBe(true);
    h.arbiter.setWindow(h.win as never, 2);
    expect(h.driver.isActive()).toBe(false);
    expect(h.timers.size).toBe(0);
    expect(h.arbiter.activeRequest()).toBeNull();

    const h2 = setup();
    h2.setFailWrite();
    expect(h2.driver.start(h2.win, h2.plan, META)).toBe(true);
    h2.advance(50);
    h2.tick();
    expect(h2.driver.isActive()).toBe(false);
    expect(h2.events.at(-1)).toMatchObject({ status: 'detached', reason: 'write-failed' });
    expect(h2.timers.size).toBe(0);

    const h3 = setup();
    const expired = planWindowEdgeTransition({
      currentBounds: { x: 0, y: 0, width: 270, height: 480 },
      petSize: { width: 270, height: 480 },
      target: {
        petRectDip: { x: 900, y: 120, width: 270, height: 480 },
        edge: 'top', displayId: 'd1', geometryVersion: 1,
      },
      currentDisplayId: 'd1', currentGeometryVersion: 1,
      monitor: {
        displayId: 'd1', physicalOrigin: { x: 0, y: 0 }, dipOrigin: { x: 0, y: 0 },
        scaleFactor: 1.5, workAreaDip: { x: 0, y: 0, width: 1920, height: 1200 }, geometryVersion: 1,
      },
      targetExpired: true,
    });
    expect(h3.driver.start(h3.win, expired, META)).toBe(false);
    expect(h3.arbiter.activeRequest()).toBeNull();
    h3.driver.reportRejected(h3.win as never, META, 'target-expired');
    expect(h3.events.at(-1)).toMatchObject({ status: 'detached', reason: 'target-expired' });
  });

  it('转场中平台窗口销毁：安全停止并释放仲裁；后续 tick 无写入', () => {
    const h = setup();
    expect(h.driver.start(h.win, h.plan, META)).toBe(true);
    h.setDestroyed();
    h.advance(50);
    h.tick();
    expect(h.driver.isActive()).toBe(false);
    expect(h.events.at(-1)).toMatchObject({ status: 'detached', reason: 'window-closed' });
    expect(h.timers.size).toBe(0);
  });
});
