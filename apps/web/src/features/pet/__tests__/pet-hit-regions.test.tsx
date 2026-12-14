// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PetHitBody, PetHitHead } from '../pet-hit-regions';

vi.mock('@/lib/i18n/use-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../stage/use-pet-raised', () => ({
  useRaisedGesture: () => ({ reset: vi.fn(), move: vi.fn(), release: vi.fn() }),
}));

const controller = { current: {} as never };

function setup(Component: typeof PetHitBody | typeof PetHitHead) {
  const onDragBegin = vi.fn();
  const bridge = { dragBegin: vi.fn(), dragTo: vi.fn(), dragEnd: vi.fn() };
  const result = render(
    <Component
      bridge={bridge as never}
      controllerRef={controller}
      resolveAndDispatch={vi.fn()}
      onDragBegin={onDragBegin}
    />,
  );
  const box = result.container.firstElementChild as HTMLElement;
  // jsdom 的 PointerEvent 未稳定携带 screen/button/buttons，使用 MouseEvent 显式构造。
  let screen = { x: 100, y: 100 };
  const firePointer = (type: 'pointerdown' | 'pointermove' | 'pointerup', buttons: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      screenX: { configurable: true, value: screen.x },
      screenY: { configurable: true, value: screen.y },
      button: { configurable: true, value: 0 },
      buttons: { configurable: true, value: buttons },
      pointerId: { configurable: true, value: 1 },
    });
    fireEvent(box, event);
  };
  return {
    box, bridge, onDragBegin,
    pointerDown: (x = 100) => { screen = { x, y: 100 }; firePointer('pointerdown', 1); },
    pointerMove: (x: number) => { screen = { x, y: 100 }; firePointer('pointermove', 1); },
    pointerUp: () => firePointer('pointerup', 0),
  };
}

describe('pet hit region drag preemption', () => {
  it.each([PetHitBody, PetHitHead])('仅越过阈值的真实拖拽触发 onDragBegin', (Component) => {
    const { box, bridge, onDragBegin, pointerDown, pointerMove, pointerUp } = setup(Component);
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
    pointerDown();
    fireEvent.click(box, { detail: 1 });
    expect(onDragBegin).toHaveBeenCalledTimes(1);
  });
});
