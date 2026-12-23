import { describe, expect, it, vi } from 'vitest';
import type { DipRect, MonitorGeometry } from '../../window-anchor-types';
import type { WindowAnchorObservation } from '../contracts';
import { PetSitController, SIT_MIN_DRAG_MS, type SitRect } from '../../pet-sit-controller';

const SIZE = { width: 200, height: 300 };

function observation(rectDip: DipRect, hwnd = 7): WindowAnchorObservation {
  return {
    identity: { hwnd, pid: process.pid + 1, threadId: 88, className: 'TargetClass', userData: 'u1' },
    rectDip: { ...rectDip },
    visible: true, minimized: false, cloaked: false, toolWindow: false,
    noActivate: false, layered: false,
  };
}

function createHarness(input: { bounds: SitRect; targetRect: DipRect; hwnd?: number }) {
  let now = 0;
  let bounds = { ...input.bounds };
  let targetRect = { ...input.targetRect };
  const hwnd = input.hwnd ?? 7;
  const timers = new Map<number, () => void>();
  const callbacks: Array<() => void> = [];
  let nextTimer = 1;
  const listWindows = vi.fn(() => [{ handle: hwnd, rect: { ...targetRect } }]);
  const probe = vi.fn(() => observation(targetRect, hwnd));
  const readRect = vi.fn(() => ({ ...targetRect }));
  const monitor: MonitorGeometry = {
    displayId: 'display-1', physicalOrigin: { x: 0, y: 0 }, dipOrigin: { x: 0, y: 0 },
    scaleFactor: 1.5, workAreaDip: { x: 0, y: 0, width: 1920, height: 1200 }, geometryVersion: 1,
  };
  const win = {
    isDestroyed: () => false,
    getBounds: () => ({ ...bounds }),
    setBounds: (next: SitRect) => { bounds = { ...next }; },
    setPosition: (x: number, y: number) => { bounds = { ...bounds, x, y }; },
  };
  const controller = new PetSitController({
    getFixedSize: () => SIZE,
    getWorkArea: () => monitor.workAreaDip,
    getDisplayBounds: () => monitor.workAreaDip,
    listWindows,
    probeWindow: probe,
    readWindowRect: readRect,
    resolveMonitor: () => monitor,
    getOwnPid: () => 1000,
    getPetWindowGeneration: () => 5,
    now: () => now,
    setInterval: ((fn: () => void) => {
      const id = nextTimer++;
      timers.set(id, fn);
      callbacks.push(fn);
      return id as unknown as ReturnType<typeof setInterval>;
    }) as typeof setInterval,
    clearInterval: ((id: ReturnType<typeof setInterval>) => {
      timers.delete(id as unknown as number);
    }) as typeof clearInterval,
    onSettle: vi.fn(),
  });
  return {
    controller, win, listWindows, probe, readRect, timers, callbacks,
    setTargetRect: (next: DipRect) => { targetRect = { ...next }; },
    bounds: () => ({ ...bounds }),
    advance: (ms: number) => { now += ms; },
    startDrag: () => {
      controller.beginDrag();
      now += SIT_MIN_DRAG_MS;
      return controller.trySit(win);
    },
    tickLatest: () => {
      const fns = [...timers.values()];
      fns.at(-1)?.();
    },
  };
}

describe('v7.11 Task 2：PetSitController 接入 WindowAnchorTracker（不恢复 125ms 全量枚举）', () => {
  it('顶框拖拽落点只做一次窗口枚举；后续跟随仅按需读矩形+低频身份复核', () => {
    const h = createHarness({
      bounds: { x: 430, y: 300, ...SIZE },
      targetRect: { x: 400, y: 600, width: 500, height: 400 },
    });
    expect(h.startDrag()).toBe(true);
    expect(h.listWindows).toHaveBeenCalledTimes(1);
    expect(h.probe).toHaveBeenCalledTimes(1);
    expect(h.readRect).toHaveBeenCalledTimes(1);
    expect(h.controller.getAnchorSnapshot()).toMatchObject({
      status: 'attached', hwnd: 7, edge: 'top', petWindowGeneration: 5,
    });
    expect(h.bounds()).toEqual({ x: 430, y: 300, ...SIZE });

    h.setTargetRect({ x: 420, y: 640, width: 500, height: 400 });
    h.advance(50);
    h.tickLatest();
    expect(h.bounds()).toEqual({ x: 450, y: 340, ...SIZE });
    expect(h.listWindows).toHaveBeenCalledTimes(1);
    expect(h.probe).toHaveBeenCalledTimes(1);
    expect(h.readRect).toHaveBeenCalledTimes(2);
    h.advance(450);
    h.tickLatest();
    expect(h.probe).toHaveBeenCalledTimes(2);
    expect(h.listWindows).toHaveBeenCalledTimes(1);
  });

  it('靠边拖拽落点（left/right）走同一锚点状态机', () => {
    const left = createHarness({
      bounds: { x: 200, y: 650, ...SIZE },
      targetRect: { x: 400, y: 600, width: 500, height: 400 },
    });
    expect(left.startDrag()).toBe(true);
    expect(left.controller.getAnchorSnapshot()).toMatchObject({ edge: 'left', hwnd: 7 });
    expect(left.bounds()).toEqual({ x: 200, y: 650, ...SIZE });

    const right = createHarness({
      bounds: { x: 900, y: 650, ...SIZE },
      targetRect: { x: 400, y: 600, width: 500, height: 400 },
    });
    expect(right.startDrag()).toBe(true);
    expect(right.controller.getAnchorSnapshot()).toMatchObject({ edge: 'right', hwnd: 7 });
    expect(right.bounds()).toEqual({ x: 900, y: 650, ...SIZE });
  });

  it('stop 清理定时器；旧定时回调不能再写新锚点', () => {
    const h = createHarness({
      bounds: { x: 430, y: 300, ...SIZE },
      targetRect: { x: 400, y: 600, width: 500, height: 400 },
    });
    expect(h.startDrag()).toBe(true);
    const oldTimer = h.callbacks[0]!;
    h.controller.stop();
    expect(h.controller.isSitting()).toBe(false);
    expect(h.controller.getAnchorSnapshot()).toMatchObject({ status: 'detached', reason: 'stopped' });
    expect(h.timers.size).toBe(0);
    const writesBefore = h.readRect.mock.calls.length;
    h.setTargetRect({ x: 800, y: 900, width: 500, height: 400 });
    oldTimer();
    expect(h.readRect.mock.calls.length).toBe(writesBefore);
    expect(h.bounds()).toEqual({ x: 430, y: 300, ...SIZE });
  });
});
