import { describe, expect, it, vi } from 'vitest';
import type { Rect } from './pet-state';
import type { PetDragWindow } from './pet-drag-controller';
import { PetThrowController, THROW_FRAME_MS, type PetThrowDeps } from './pet-throw-controller';
import { THROW_MIN_DRAG_PX } from './pet-throw-physics';

const AREA: Rect = { x: 0, y: 0, width: 1920, height: 1040 };
const SIZE = { width: 260, height: 340 };

/** 可驱动的帧定时器：捕获 tick 回调手动推进（返回 vi.fn 供断言） */
function makeTimers() {
  let cb: (() => void) | null = null;
  const set = vi.fn((fn: () => void) => {
    cb = fn;
    return 1;
  });
  const clear = vi.fn();
  const deps = {
    setInterval: set as unknown as typeof setInterval,
    clearInterval: clear as unknown as typeof clearInterval,
  };
  return { deps, set, clear, tick: () => cb?.() };
}

function makeWindow(bounds: { x: number; y: number }, destroyed = false, size = SIZE) {
  const state = { ...bounds, ...size };
  const win = {
    isDestroyed: () => destroyed,
    getBounds: () => ({ ...state }),
    setPosition: (x: number, y: number) => {
      state.x = x;
      state.y = y;
    },
  } as unknown as PetDragWindow;
  return { win, state };
}

function makeController(overrides: Partial<PetThrowDeps> = {}) {
  const timers = makeTimers();
  const onSettle = vi.fn();
  const controller = new PetThrowController({
    ...timers.deps,
    getWorkArea: () => AREA,
    onSettle,
    ...overrides,
  });
  return { controller, timers, onSettle };
}

describe('PetThrowController 惯性滑行', () => {
  it('速度低于停止阈值：不滑行，直接贴边回正 + 落位持久化', () => {
    const { controller, timers, onSettle } = makeController();
    // 距右边缘 10 DIP（<= 进入阈值 28）→ 贴右：x = 1920 - 260 - 8
    const { win, state } = makeWindow({ x: 1650, y: 400 });

    controller.start(win, { x: 0, y: 0 });

    expect(timers.set).not.toHaveBeenCalled();
    expect(state.x).toBe(1920 - 260 - 8);
    expect(state.y).toBe(400);
    expect(onSettle).toHaveBeenCalledTimes(1);
    expect(controller.isThrowing()).toBe(false);
  });

  it('速度够快：逐帧滑行、阻尼衰减到阈值后落位持久化并清定时器', () => {
    const { controller, timers, onSettle } = makeController();
    const { win, state } = makeWindow({ x: 300, y: 400 });

    controller.start(win, { x: 1000, y: 0 });
    expect(timers.set).toHaveBeenCalledTimes(1);
    expect(controller.isThrowing()).toBe(true);

    for (let i = 0; i < 200 && controller.isThrowing(); i += 1) timers.tick();

    expect(state.x).toBeGreaterThan(300); // 确实向右滑了
    expect(onSettle).toHaveBeenCalledTimes(1);
    expect(timers.clear).toHaveBeenCalled();
    expect(controller.isThrowing()).toBe(false);
  });

  it('滑行中把窗口约束进工作区（不会飞出屏幕）', () => {
    const { controller, timers } = makeController();
    const { win, state } = makeWindow({ x: 20, y: 400 });

    controller.start(win, { x: -9000, y: 0 }); // 向左极速甩
    timers.tick();

    expect(state.x).toBe(8); // 夹到左边界（PET_EDGE_MARGIN=8）
    controller.stop();
  });

  it('stop 清理定时器；已销毁窗口不启动滑行', () => {
    const { controller, timers } = makeController();
    const { win } = makeWindow({ x: 300, y: 400 });

    controller.start(win, { x: 1000, y: 0 });
    controller.stop();
    expect(timers.clear).toHaveBeenCalled();
    expect(controller.isThrowing()).toBe(false);

    const { win: destroyed } = makeWindow({ x: 300, y: 400 }, true);
    controller.start(destroyed, { x: 1000, y: 0 });
    expect(timers.set).toHaveBeenCalledTimes(1); // 仅第一次真正起了定时器
  });

  it('工作区不可判定：安全停止并落位', () => {
    const { controller, timers, onSettle } = makeController({ getWorkArea: () => null as unknown as Rect });
    const { win } = makeWindow({ x: 300, y: 400 });

    controller.start(win, { x: 1000, y: 0 });
    timers.tick();

    expect(controller.isThrowing()).toBe(false);
    expect(onSettle).toHaveBeenCalledTimes(1);
  });

  it('误触拖拽（累计位移 < THROW_MIN_DRAG_PX）：不滑行也不贴边，只落位', () => {
    const { controller, timers, onSettle } = makeController();
    const { win, state } = makeWindow({ x: 1650, y: 400 }); // 距右边缘 10px：正常应会被吸附

    controller.start(win, { x: 1000, y: 0 }, THROW_MIN_DRAG_PX - 1);

    expect(timers.set).not.toHaveBeenCalled();
    expect(state.x).toBe(1650); // 未被吸附、未滑行
    expect(onSettle).toHaveBeenCalledTimes(1);
  });

  it('帧间隔约 60fps', () => {
    expect(THROW_FRAME_MS).toBe(16);
  });
});

describe('PetThrowController 按可见画框贴边（B-207）', () => {
  const BIG = { width: 500, height: 667 };
  const INSETS = { left: 70, right: 70, top: 60, bottom: 40 };
  const CONTENT_WIDTH = BIG.width - INSETS.left - INSETS.right;

  it('松手即贴边：按画框判定并吸附，透明窗允许外溢（旧实现按整窗会留 70 DIP 间隙）', () => {
    const beginMotion = vi.fn(() => 'throw-1');
    const { controller, onSettle } = makeController({
      getFixedSize: () => BIG,
      getContentInsets: () => INSETS,
      beginMotion,
    });
    // 画框右缘 = 1480+70+360 = 1910，距工作区右缘 10 DIP（≤ 12 进入阈值）
    const { win, state } = makeWindow({ x: 1480, y: 100 }, false, BIG);
    controller.start(win, { x: 0, y: 0 });
    expect(beginMotion).toHaveBeenCalledWith(win, INSETS);
    expect(state.x).toBe(1482);
    expect(state.y).toBe(100);
    expect(state.x + INSETS.left + CONTENT_WIDTH).toBe(AREA.width - 8);
    expect(onSettle).toHaveBeenCalledTimes(1);
  });

  it('惯性滑行按画框夹紧到工作区，窗口可外溢而画框贴边', () => {
    const beginMotion = vi.fn(() => 'throw-2');
    const { controller, timers } = makeController({
      getFixedSize: () => BIG,
      getContentInsets: () => INSETS,
      beginMotion,
    });
    const { win, state } = makeWindow({ x: 1300, y: 100 }, false, BIG);
    controller.start(win, { x: 2000, y: 0 });
    for (let i = 0; i < 200 && controller.isThrowing(); i += 1) timers.tick();
    expect(state.x).toBe(1482);
    expect(state.x + INSETS.left + CONTENT_WIDTH).toBe(AREA.width - 8);
    expect(state.x + BIG.width).toBeGreaterThan(AREA.width);
    expect(beginMotion).toHaveBeenCalledWith(win, INSETS);
  });
});
