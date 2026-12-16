import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Display } from 'electron';
import { DisplayGeometryRegistry } from './display-geometry';

function display(id: number, x: number, scaleFactor: number): Display {
  return {
    id, scaleFactor, internal: false,
    bounds: { x, y: 0, width: 1280, height: 720 },
    workArea: { x, y: 0, width: 1280, height: 680 },
  } as Display;
}

function screenStub(displays: Display[]) {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  return {
    api: {
      getAllDisplays: vi.fn(() => displays),
      getPrimaryDisplay: vi.fn(() => displays[0]),
      // 测试用简化映射；真实 Electron 在混合 DPI/负原点的行为仍需真机验证。
      dipToScreenRect: vi.fn((_window: null, rect: { x: number; y: number; width: number; height: number }) => ({
        x: Math.round(rect.x * 1.5), y: Math.round(rect.y * 1.5),
        width: Math.round(rect.width * 1.5), height: Math.round(rect.height * 1.5),
      })),
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => { handlers.set(event, fn); }),
      off: vi.fn((event: string) => { handlers.delete(event); }),
    },
    emit(event: string) { handlers.get(event)?.({}, {}, []); },
    handlers,
  };
}

describe('DisplayGeometryRegistry', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('maps Electron DIP and physical bounds without deriving global DIP origin', () => {
    const screen = screenStub([display(1, 0, 1), display(2, -1280, 1.5)]);
    const registry = new DisplayGeometryRegistry({ screenApi: screen.api as never, now: () => 1234 });
    const snapshot = registry.getSnapshot();
    expect(snapshot.geometryVersion).toBe(1);
    expect(snapshot.displays[1]).toMatchObject({
      displayId: '2', scaleFactor: 1.5,
      boundsDip: { x: -1280, y: 0, width: 1280, height: 720 },
      boundsPhysical: { x: -1920, y: 0, width: 1920, height: 1080 },
    });
    expect(snapshot.displays[0]!.isPrimary).toBe(true);
    expect(snapshot.displays[1]!.isPrimary).toBe(false);
  });

  it('coalesces metrics events and rejects stale or unknown geometry', () => {
    vi.useFakeTimers();
    const screen = screenStub([display(1, 0, 1)]);
    const registry = new DisplayGeometryRegistry({ screenApi: screen.api as never });
    registry.getSnapshot();
    screen.emit('display-metrics-changed');
    screen.emit('display-metrics-changed');
    vi.advanceTimersByTime(100);
    expect(screen.api.getAllDisplays).toHaveBeenCalledTimes(2);
    expect(() => registry.getDisplay('1', 1)).toThrowError('GEOMETRY_STALE');
    expect(() => registry.getDisplay('missing')).toThrowError('UNKNOWN_DISPLAY');
  });

  it('removes listeners and pending timers on dispose', () => {
    vi.useFakeTimers();
    const screen = screenStub([display(1, 0, 1)]);
    const registry = new DisplayGeometryRegistry({ screenApi: screen.api as never });
    registry.getSnapshot();
    registry.dispose();
    expect(screen.api.off).toHaveBeenCalledTimes(3);
    screen.emit('display-added');
    vi.advanceTimersByTime(200);
    expect(screen.api.getAllDisplays).toHaveBeenCalledTimes(1);
  });

  it('notifies subscribers after refresh; unsubscribe/dispose release listeners', () => {
    const screen = screenStub([display(1, 0, 1)]);
    const registry = new DisplayGeometryRegistry({ screenApi: screen.api as never });
    const listener = vi.fn();
    const unsubscribe = registry.subscribe(listener);
    registry.getSnapshot();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    registry.refresh();
    expect(listener).toHaveBeenCalledTimes(1);
    registry.subscribe(listener);
    registry.dispose();
    expect(() => registry.refresh()).toThrowError('DisplayGeometryRegistry disposed');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(typeof registry.subscribe(listener)).toBe('function');
  });
});
