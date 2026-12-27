// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PetHitBody, PetHitHead } from '../pet-hit-regions';

vi.mock('@/lib/i18n/use-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../stage/use-pet-raised', () => ({
  useRaisedGesture: () => ({ reset: vi.fn(), move: vi.fn(), release: vi.fn() }),
}));

const controller = { current: {} as never };

function setup(Component: typeof PetHitBody | typeof PetHitHead) {
  const onDragBegin = vi.fn();
  const onDragEnd = vi.fn();
  const resolveAndDispatch = vi.fn();
  const bridge = { dragBegin: vi.fn(), dragTo: vi.fn(), dragEnd: vi.fn(), showMenu: vi.fn() };
  const result = render(
    <Component
      bridge={bridge as never}
      controllerRef={controller}
      resolveAndDispatch={resolveAndDispatch}
      onDragBegin={onDragBegin}
      onDragEnd={onDragEnd}
    />,
  );
  const box = result.container.firstElementChild as HTMLElement;
  // jsdom 的 PointerEvent 未稳定携带 screen/button/buttons，使用 MouseEvent 显式构造。
  let screen = { x: 100, y: 100 };
  const firePointer = (
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    buttons: number,
    pointerId = 1,
  ) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      screenX: { configurable: true, value: screen.x },
      screenY: { configurable: true, value: screen.y },
      button: { configurable: true, value: 0 },
      buttons: { configurable: true, value: buttons },
      pointerId: { configurable: true, value: pointerId },
    });
    fireEvent(box, event);
  };
  return {
    box, bridge, onDragBegin, onDragEnd, resolveAndDispatch, unmount: result.unmount,
    pointerDown: (x = 100, pointerId = 1) => {
      screen = { x, y: 100 };
      const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        screenX: { configurable: true, value: x }, screenY: { configurable: true, value: 100 },
        button: { configurable: true, value: 0 }, buttons: { configurable: true, value: 1 },
        pointerId: { configurable: true, value: pointerId },
      });
      fireEvent(box, event);
    },
    pointerMove: (x: number, pointerId = 1) => {
      screen = { x, y: 100 };
      firePointer('pointermove', 1, pointerId);
    },
    pointerUp: (pointerId = 1) => firePointer('pointerup', 0, pointerId),
    pointerCancel: (pointerId = 1) => firePointer('pointercancel', 0, pointerId),
    releaseWithoutUp: () => firePointer('pointermove', 0),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('pet hit region drag preemption', () => {
  it.each([PetHitBody, PetHitHead])('仅越过阈值的真实拖拽触发 onDragBegin', (Component) => {
    const { box, bridge, onDragBegin, onDragEnd, pointerDown, pointerMove, pointerUp } = setup(Component);
    pointerDown();
    expect(onDragBegin).not.toHaveBeenCalled();

    pointerMove(103);
    expect(onDragBegin).not.toHaveBeenCalled();
    pointerMove(110);
    expect(bridge.dragBegin).toHaveBeenCalledTimes(1);
    expect(onDragBegin).toHaveBeenCalledTimes(1);

    pointerMove(112);
    expect(onDragBegin).toHaveBeenCalledTimes(1);
    pointerUp();
    expect(onDragEnd).toHaveBeenCalledTimes(1);
    expect(onDragEnd).toHaveBeenLastCalledWith('end');
    pointerUp(); // 重复 up 不得产生第二次 end。
    expect(onDragEnd).toHaveBeenCalledTimes(1);
    pointerDown();
    fireEvent.click(box, { detail: 1 });
    expect(onDragBegin).toHaveBeenCalledTimes(1);
  });

  it.each([PetHitBody, PetHitHead])('active 后重复 down 先 cancel 旧拖拽，不丢失主进程 end', (Component) => {
    const { bridge, onDragEnd, pointerDown, pointerMove, pointerUp } = setup(Component);
    pointerDown();
    pointerMove(110);
    pointerDown(100, 2); // 第二根手指被忽略，不接管归属指针。
    expect(bridge.dragEnd).not.toHaveBeenCalled();
    pointerUp();

    pointerDown();
    pointerMove(110);
    pointerDown(); // 丢失首次 up 后的新归属按下：先关闭旧拖拽。
    expect(onDragEnd).toHaveBeenCalledTimes(2);
    expect(onDragEnd).toHaveBeenNthCalledWith(2, 'cancel');
    expect(bridge.dragEnd).toHaveBeenCalledTimes(2);
    pointerUp();
    expect(onDragEnd).toHaveBeenCalledTimes(2);
  });

  it.each([PetHitBody, PetHitHead])('active 拖拽中卸载补一次 cancel，普通按下卸载不多报', (Component) => {
    const idle = setup(Component);
    idle.pointerDown();
    idle.unmount();
    expect(idle.onDragEnd).not.toHaveBeenCalled();
    expect(idle.bridge.dragEnd).not.toHaveBeenCalled();

    const active = setup(Component);
    active.pointerDown();
    active.pointerMove(110);
    active.unmount();
    expect(active.onDragEnd).toHaveBeenCalledTimes(1);
    expect(active.onDragEnd).toHaveBeenCalledWith('cancel');
    expect(active.bridge.dragEnd).toHaveBeenCalledTimes(1);
  });

  it.each([PetHitBody, PetHitHead])('普通点击/长按无 drag begin/end；cancel 与自愈只上报一次', (Component) => {
    const { onDragBegin, onDragEnd, pointerDown, pointerUp, pointerMove, pointerCancel, releaseWithoutUp } = setup(Component);
    pointerDown();
    pointerUp();
    expect(onDragBegin).not.toHaveBeenCalled();
    expect(onDragEnd).not.toHaveBeenCalled();

    pointerDown();
    pointerMove(110);
    pointerCancel();
    expect(onDragEnd).toHaveBeenCalledTimes(1);
    expect(onDragEnd).toHaveBeenLastCalledWith('cancel');
    releaseWithoutUp();
    expect(onDragEnd).toHaveBeenCalledTimes(1);

    pointerDown();
    pointerMove(110);
    releaseWithoutUp();
    expect(onDragEnd).toHaveBeenCalledTimes(2);
    expect(onDragEnd).toHaveBeenLastCalledWith('cancel');
    pointerCancel();
    expect(onDragEnd).toHaveBeenCalledTimes(2);
  });

  it.each([PetHitBody, PetHitHead])('第二根手指的 move/up/cancel 不接管也不结束主拖拽', (Component) => {
    const { bridge, onDragBegin, onDragEnd, pointerDown, pointerMove, pointerUp, pointerCancel } = setup(Component);
    pointerDown(100, 1);
    pointerMove(110, 1);
    expect(bridge.dragBegin).toHaveBeenCalledTimes(1);
    expect(onDragBegin).toHaveBeenCalledTimes(1);

    pointerDown(200, 2);
    pointerMove(250, 2);
    pointerUp(2);
    pointerCancel(2);
    expect(onDragBegin).toHaveBeenCalledTimes(1);
    expect(onDragEnd).not.toHaveBeenCalled();
    expect(bridge.dragEnd).not.toHaveBeenCalled();

    pointerMove(112, 1);
    expect(bridge.dragTo).toHaveBeenCalled();
    pointerUp(1);
    expect(onDragEnd).toHaveBeenCalledTimes(1);
    expect(onDragEnd).toHaveBeenLastCalledWith('end');
  });

  it.each([
    [PetHitBody, 'body'],
    [PetHitHead, 'head'],
  ] as const)('按住 500ms 触发一次长按并跳过 tap；第二指点按不重置主计时', (Component, region) => {
    vi.useFakeTimers();
    const { box, resolveAndDispatch, pointerDown, pointerUp, unmount } = setup(Component);
    pointerDown(100, 1);
    act(() => { vi.advanceTimersByTime(499); });
    expect(resolveAndDispatch).not.toHaveBeenCalled();
    pointerDown(200, 2);
    act(() => { vi.advanceTimersByTime(1); });
    expect(resolveAndDispatch).toHaveBeenCalledTimes(1);
    expect(resolveAndDispatch).toHaveBeenCalledWith({ kind: 'touch', region, gesture: 'longpress' });
    pointerUp(2);
    pointerUp(1);
    fireEvent.click(box, { detail: 1 });
    expect(resolveAndDispatch).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(resolveAndDispatch).toHaveBeenCalledTimes(1);
    unmount();
  });

  it.each([
    [PetHitBody, 'body'],
    [PetHitHead, 'head'],
  ] as const)('真机修复：%s 右键弹出桌宠菜单（阻止默认菜单）', (Component, _region) => {
    const { box, bridge } = setup(Component);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    fireEvent(box, event);
    expect(bridge.showMenu).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('跨命中盒单主指门控：双指同按 head+body 只由首指触发一次长按，释放后可正常点按', () => {
    vi.useFakeTimers();
    const resolve = vi.fn();
    const bridge = { dragBegin: vi.fn(), dragTo: vi.fn(), dragEnd: vi.fn(), showMenu: vi.fn() };
    const view = render(
      <>
        <PetHitBody bridge={bridge as never} controllerRef={controller} resolveAndDispatch={resolve} />
        <PetHitHead bridge={bridge as never} controllerRef={controller} resolveAndDispatch={resolve} />
      </>,
    );
    const body = view.container.children[0] as HTMLElement;
    const head = view.container.children[1] as HTMLElement;
    const fire = (el: HTMLElement, type: string, pointerId: number, buttons: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        screenX: { configurable: true, value: 100 }, screenY: { configurable: true, value: 100 },
        button: { configurable: true, value: 0 }, buttons: { configurable: true, value: buttons },
        pointerId: { configurable: true, value: pointerId },
      });
      fireEvent(el, event);
    };
    fire(head, 'pointerdown', 1, 1);
    act(() => { vi.advanceTimersByTime(300); });
    fire(body, 'pointerdown', 2, 1);
    act(() => { vi.advanceTimersByTime(250); });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith({ kind: 'touch', region: 'head', gesture: 'longpress' });
    fire(body, 'pointerup', 2, 0);
    fire(head, 'pointerup', 1, 0);
    fireEvent.click(body, { detail: 1 });
    expect(resolve).toHaveBeenCalledTimes(1);

    fire(body, 'pointerdown', 3, 1);
    fire(body, 'pointerup', 3, 0);
    fireEvent.click(body, { detail: 1 });
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(resolve).toHaveBeenLastCalledWith({ kind: 'touch', region: 'body', gesture: 'tap' });
    view.unmount();
  });
});
