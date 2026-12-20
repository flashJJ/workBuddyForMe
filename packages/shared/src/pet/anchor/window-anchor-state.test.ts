import { describe, expect, it } from 'vitest';
import {
  PET_WINDOW_ANCHOR_STALE_MS,
  PetWindowAnchorStateTracker,
  createIdleWindowAnchorState,
  parsePetWindowAnchorStateEvent,
  type PetWindowAnchorStateEvent,
} from './window-anchor-state';

function event(overrides: Partial<PetWindowAnchorStateEvent> = {}): PetWindowAnchorStateEvent {
  return {
    status: 'attached',
    reason: null,
    edge: 'top',
    contact: { offsetX: 30, offsetY: -480, contactToleranceDip: 8 },
    actualSpeedDip: 12,
    targetSpeedDip: 20,
    movementId: 'sit-1',
    petWindowGeneration: 2,
    anchorGeneration: 1,
    timestamp: 1000,
    ...overrides,
  };
}

describe('v7.11 Task 3：窗口锚点状态共享契约（TR-3.3）', () => {
  it('严格校验：未知状态/原因/边缘/键、非有限数值、缺失或非法 generation 均拒绝', () => {
    expect(parsePetWindowAnchorStateEvent(event())).toEqual(event());
    expect(parsePetWindowAnchorStateEvent(event({ status: 'idle', edge: null, contact: null, anchorGeneration: 0 })))
      .toMatchObject({ status: 'idle', anchorGeneration: 0 });
    expect(parsePetWindowAnchorStateEvent(event({ status: 'detached', reason: 'window-closed', edge: null, contact: null })))
      .toMatchObject({ status: 'detached', reason: 'window-closed' });
    expect(parsePetWindowAnchorStateEvent(event({ status: 'transitioning', movementId: 't-1' })))
      .toMatchObject({ status: 'transitioning', movementId: 't-1' });

    const rejects: Array<Record<string, unknown>> = [
      { ...event(), status: 'unknown' },
      { ...event(), reason: 'bad-reason', status: 'detached' },
      { ...event(), edge: 'bottom' },
      { ...event(), actualSpeedDip: Number.NaN },
      { ...event(), targetSpeedDip: -1 },
      { ...event(), actualSpeedDip: 99999 },
      { ...event(), petWindowGeneration: -1 },
      { ...event(), petWindowGeneration: 1.5 },
      { ...event(), anchorGeneration: '1' as unknown as number },
      { ...event(), timestamp: Number.POSITIVE_INFINITY },
      { ...event(), movementId: '' },
      { ...event(), extra: 1 },
      { ...event(), status: 'attached', edge: null },
      { ...event(), status: 'attached', contact: null },
      { ...event(), status: 'attached', anchorGeneration: 0 },
      { ...event(), status: 'detached', reason: null },
      { ...event(), contact: { offsetX: 1, offsetY: 2 } },
      { ...event(), paused: false },
    ];
    for (const raw of rejects) expect(parsePetWindowAnchorStateEvent(raw)).toBeNull();
    expect(parsePetWindowAnchorStateEvent(null)).toBeNull();
  });

  it('幂等归约：重复事件幂等；旧窗口代际/旧锚点/旧时间戳/旧 movement 事件拒绝；新一代可重置', () => {
    const tracker = new PetWindowAnchorStateTracker();
    expect(tracker.current).toEqual(createIdleWindowAnchorState(0));
    expect(tracker.apply(event(), 100)).toBe(true);
    expect(tracker.apply(event(), 101)).toBe(true);
    expect(tracker.current.receivedAt).toBe(101);

    // 旧窗口代际与旧锚点均拒绝
    expect(tracker.apply(event({ petWindowGeneration: 1 }), 200)).toBe(false);
    expect(tracker.apply(event({ anchorGeneration: 0, status: 'idle', edge: null, contact: null }), 200)).toBe(false);
    // 同锚点旧时间戳拒绝
    expect(tracker.apply(event({ timestamp: 999, actualSpeedDip: 1 }), 200)).toBe(false);
    // 旧 movementId 的停止/附着不得覆盖当前转场
    expect(tracker.apply(event({
      status: 'transitioning', movementId: 't-2', anchorGeneration: 2, timestamp: 1200,
      edge: 'left', contact: { offsetX: -270, offsetY: 12, contactToleranceDip: 8 },
    }), 300)).toBe(true);
    expect(tracker.apply(event({
      status: 'detached', reason: 'stopped', edge: null, contact: null,
      movementId: 'sit-1', anchorGeneration: 2, timestamp: 1300,
    }), 301)).toBe(false);
    expect(tracker.apply(event({
      status: 'paused', reason: 'paused', movementId: 't-2', anchorGeneration: 2, timestamp: 1300,
    }), 301)).toBe(true);
    // 新锚点可在同代际切换；新窗口代际重置
    expect(tracker.apply(event({ anchorGeneration: 3, movementId: 'sit-2', timestamp: 1400 }), 400)).toBe(true);
    expect(tracker.apply(event({ petWindowGeneration: 3, anchorGeneration: 1, movementId: 'sit-3', timestamp: 100 }), 500))
      .toBe(true);
    expect(tracker.current.petWindowGeneration).toBe(3);
    expect(tracker.apply(event({ petWindowGeneration: 2, anchorGeneration: 9, timestamp: 9999 }), 501)).toBe(false);
  });

  it('超时读取安全归 idle，且不改变窗口/锚点代际基线', () => {
    const tracker = new PetWindowAnchorStateTracker({ staleMs: 100 });
    expect(tracker.apply(event(), 1000)).toBe(true);
    expect(tracker.read(1100).status).toBe('attached');
    const idle = tracker.read(1100 + PET_WINDOW_ANCHOR_STALE_MS);
    expect(idle).toMatchObject({
      status: 'idle', reason: null, edge: null, contact: null, movementId: null,
      petWindowGeneration: 2, anchorGeneration: 0, timestamp: 1100 + PET_WINDOW_ANCHOR_STALE_MS,
    });
    expect(tracker.apply(event({ timestamp: 2000, movementId: 'sit-2' }), 1200)).toBe(true);
    tracker.reset(1300);
    expect(tracker.current).toMatchObject({ status: 'idle', petWindowGeneration: 2 });
  });
});
