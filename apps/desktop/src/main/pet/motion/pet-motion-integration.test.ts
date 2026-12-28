import { describe, expect, it, vi } from 'vitest';
import type { Rect } from '../pet-state';
import type { PetManagerDeps } from '../pet-types';
import type { WindowEdge } from '../../pet-sit/win32-windows';
import { createPetMotionControllers } from './pet-motion';

const SIZE = { width: 271, height: 480 };
const AREA: Rect = { x: 0, y: 0, width: 1920, height: 1000 };
const DISPLAY: Rect = { x: 0, y: 0, width: 1920, height: 1040 };

function createHarness(options: {
  getContentInsets?: () => { left: number; top: number; right: number; bottom: number } | null;
} = {}) {
  let now = 1000;
  let seq = 0;
  const intervals = new Map<number, () => void>();
  const timeouts = new Map<number, { fn: () => void; at: number }>();
  const writes: Array<Rect & { at: number }> = [];
  let bounds: Rect = { x: 300, y: 500, ...SIZE };
  let destroyed = false;
  let windows: WindowEdge[] = [];
  let cursor = { x: 400, y: 600 };
  const win = {
    isDestroyed: () => destroyed,
    getBounds: () => ({ ...bounds }),
    setBounds: (next: Rect) => { bounds = { ...next }; writes.push({ ...next, at: now }); },
    setPosition: (x: number, y: number) => { bounds = { ...bounds, x, y }; writes.push({ ...bounds, at: now }); },
  };
  const deps = {
    userDataDir: '',
    boot: null,
    getMainWindow: () => null,
    getWorkArea: () => AREA,
    getDisplayBounds: () => DISPLAY,
    getWindowDisplayId: () => 'display-a',
    listWindows: () => windows,
    getCursor: () => ({ x: 400, y: 600 }),
    now: () => now,
    setInterval: ((fn: () => void) => {
      const id = ++seq;
      intervals.set(id, fn);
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
    getCursor: () => cursor,
    persist: vi.fn(),
    forceInteractive: vi.fn(),
    getFixedSize: () => SIZE,
    ...(options.getContentInsets ? { getContentInsets: options.getContentInsets } : {}),
  });
  motion.arbiter.setWindow(win, 7);
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timeouts.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at <= now) { timeouts.delete(id); timer.fn(); }
    }
  };
  const tickIntervals = () => {
    for (const fn of [...intervals.values()]) fn();
  };
  return {
    motion, win, writes, deps, advance, tickIntervals,
    setCursor: (x: number, y: number) => { cursor = { x, y }; },
    setWindows: (edges: WindowEdge[]) => { windows = edges; },
    setDestroyed: (v: boolean) => { destroyed = v; },
    readBounds: () => ({ ...bounds }),
    intervalCount: () => intervals.size,
    setBounds: (next: Rect) => { bounds = { ...next }; },
  };
}

describe('v7.8 Task 4 移动控制器仲裁集成（TR-4.1/4.2/4.3）', () => {
  it('漫游经仲裁写入固定尺寸 ≤30Hz；拖拽抢占停止漫游，坐立/抛掷无法并行；坐立跟随经仲裁', () => {
    const h = createHarness();
    expect(h.motion.startRoam(h.win, { movementId: 'roam-1' })).toBe(true);
    expect(h.motion.arbiter.activeRequest()).toMatchObject({ source: 'roam', movementId: 'roam-1' });
    expect(h.intervalCount()).toBe(1);
    for (let i = 0; i < 12; i += 1) { h.advance(34); h.tickIntervals(); }
    expect(h.writes.length).toBeGreaterThan(2);
    for (let i = 1; i < h.writes.length; i += 1) {
      expect(h.writes[i]!.at - h.writes[i - 1]!.at).toBeGreaterThanOrEqual(34);
    }
    expect(h.writes.every((w) => w.width === SIZE.width && w.height === SIZE.height)).toBe(true);
    expect(h.writes.every((w) => w.y >= 500 && w.y <= 512)).toBe(true); // 底部安全通道 y=1000-480-8
    const roamWritesBefore = h.writes.length;
    // 用户拖拽抢占漫游
    h.setCursor(350, 550);
    h.motion.drag.begin(h.win);
    expect(h.motion.arbiter.activeRequest()).toMatchObject({ source: 'drag', crossDisplay: true });
    expect(h.motion.roam.snapshot().state).toBe('stopped');
    expect(h.intervalCount()).toBe(0);
    expect(h.motion.startRoam(h.win)).toBe(false); // 拖拽中低优先级漫步被拒
    // 多屏拖拽：光标移到负坐标副屏（AREA 之外）不得被旧显示器工作区夹取
    h.setCursor(-1200, 500);
    h.advance(40);
    h.motion.drag.dragTo(h.win);
    const crossScreen = h.writes.at(-1)!;
    expect(crossScreen.x).toBeLessThan(-1000); // AREA 之外（旧显示器工作区夹取会钳到 x>=8）
    expect(crossScreen.y).toBeLessThan(490);
    expect(crossScreen.width).toBe(SIZE.width);
    expect(crossScreen.height).toBe(SIZE.height);
    expect(h.writes.length).toBeGreaterThan(roamWritesBefore);
    h.setCursor(380, 570);
    h.advance(40);
    h.motion.drag.dragTo(h.win);
    expect(h.writes.at(-1)!.x).toBeGreaterThan(300);
    expect(h.writes.at(-1)!.y).toBeGreaterThan(500);
    // 拖动 ≥1s 松手落在窗口顶边：坐立经仲裁跟随
    h.advance(1100);
    h.setWindows([{ handle: 1, rect: { x: 260, y: 570, width: 500, height: 400 } }]);
    // 当前窗底边 = bounds.y+480；把坐面设到当前脚底附近
    const feet = h.readBounds().y + SIZE.height;
    h.setWindows([{ handle: 1, rect: { x: 260, y: feet, width: 500, height: 400 } }]);
    h.motion.drag.end(h.win);
    expect(h.motion.arbiter.activeRequest()?.source).toBe('sit');
    expect(h.motion.startRoam(h.win)).toBe(false);
    for (let i = 0; i < 8; i += 1) { h.advance(125); h.tickIntervals(); }
    expect(h.readBounds().width).toBe(SIZE.width);
    expect(h.readBounds().height).toBe(SIZE.height);
    expect(h.motion.sit.isSitting()).toBe(true);
    // v7.11 Task 5：坐立跟随目标跨显示移动，仲裁层不得按旧显示工作区裁剪坐标（由 tracker 按目标显示器校验）
    const sitRequest = h.motion.arbiter.activeRequest()!;
    expect(sitRequest.crossDisplay).toBe(true);
    h.advance(60);
    expect(h.motion.arbiter.writeBounds(h.win as never, sitRequest.movementId, { x: -1400, y: 200, ...SIZE })).toBe(true);
    expect(h.writes.at(-1)!.x).toBe(-1400);
    expect(h.writes.at(-1)!.width).toBe(SIZE.width);
    // 再次拖拽抢占坐立
    h.motion.drag.begin(h.win);
    expect(h.motion.arbiter.activeRequest()?.source).toBe('drag');
    expect(h.motion.sit.isSitting()).toBe(false);
    h.motion.drag.end(null);
  });

  it('抛掷与漫游/坐立互斥：抛掷期间拒绝漫游，拖拽立即抢占抛掷并清定时器', () => {
    const h = createHarness();
    // 用无任务栏/无窗口环境模拟松手不坐、直接抛掷
    const deps = h.deps as unknown as Record<string, unknown>;
    deps.getWorkArea = () => ({ x: 0, y: 0, width: 1920, height: 1040 });
    deps.getDisplayBounds = () => ({ x: 0, y: 0, width: 1920, height: 1040 });
    h.setCursor(300, 500);
    h.motion.drag.begin(h.win);
    h.setCursor(360, 500); // 位移 60 DIP
    h.advance(40);
    h.motion.drag.dragTo(h.win);
    h.advance(40);
    h.motion.drag.end(h.win);
    expect(h.motion.arbiter.activeRequest()?.source).toBe('throw');
    expect(h.intervalCount()).toBe(1);
    expect(h.motion.startRoam(h.win)).toBe(false);
    h.advance(34);
    h.tickIntervals();
    expect(h.writes.every((w) => w.width === SIZE.width && w.height === SIZE.height)).toBe(true);
    h.motion.drag.begin(h.win);
    expect(h.motion.arbiter.activeRequest()?.source).toBe('drag');
    expect(h.motion.thrower.isThrowing()).toBe(false);
    expect(h.intervalCount()).toBe(0);
    h.motion.drag.end(null);
  });

  it('抛掷请求携带可见画框内缩：滑行/贴边按画框而不是透明窗，透明窗允许外溢', () => {
    const insets = { left: 60, right: 60, top: 90, bottom: 30 };
    const h = createHarness({ getContentInsets: () => insets });
    const deps = h.deps as unknown as Record<string, unknown>;
    deps.getWorkArea = () => ({ x: 0, y: 0, width: 1920, height: 1040 });
    deps.getDisplayBounds = () => ({ x: 0, y: 0, width: 1920, height: 1040 });
    h.setBounds({ x: 1500, y: 500, ...SIZE });
    h.motion.thrower.start(h.win, { x: 2000, y: 0 }, 100);
    expect(h.motion.arbiter.activeRequest()).toMatchObject({ source: 'throw', contentInsets: insets });
    for (let i = 0; i < 100 && h.motion.thrower.isThrowing(); i += 1) { h.advance(34); h.tickIntervals(); }
    expect(h.motion.thrower.isThrowing()).toBe(false);
    const contentWidth = SIZE.width - insets.left - insets.right;
    const final = h.readBounds();
    expect(final.x + insets.left + contentWidth).toBe(1920 - 8);
    expect(final.x + SIZE.width).toBeGreaterThan(1920);
  });

  it('窗口换代/销毁后旧移动失效，旧回调不能写新窗口；旧代际请求被拒', () => {
    const h = createHarness();
    expect(h.motion.startRoam(h.win, { movementId: 'roam-old' })).toBe(true);
    const oldWin = h.win;
    const oldWriteCount = h.writes.length;
    h.motion.arbiter.setWindow(null, 8);
    expect(h.motion.roam.snapshot().state).toBe('stopped');
    expect(h.motion.arbiter.writeBounds(oldWin as never, 'roam-old', { x: 700, y: 500, ...SIZE })).toBe(false);
    expect(h.writes.length).toBe(oldWriteCount);
    const newBounds = { x: 700, y: 500, ...SIZE };
    const newWin = {
      isDestroyed: () => false,
      getBounds: () => ({ ...newBounds }),
      setBounds: vi.fn(),
      setPosition: vi.fn(),
    };
    h.motion.arbiter.setWindow(newWin as never, 9);
    expect(h.motion.arbiter.begin({ movementId: 'roam-stale', windowGeneration: 7, source: 'roam' }).reason)
      .toBe('stale-generation');
    expect(h.motion.arbiter.writeBounds(newWin as never, 'roam-old', newBounds)).toBe(false);
    newWin.setBounds.mockClear();
    h.setBounds(newBounds);
    h.motion.arbiter.setWindow(oldWin as never, 10);
    h.setDestroyed(true);
    expect(h.motion.startRoam(oldWin)).toBe(false);
    expect(newWin.setBounds).not.toHaveBeenCalled();
  });
});
