import { describe, expect, it } from 'vitest';
import {
  PET_WINDOW_ANCHOR_MAX_SPEED_DIP,
  parsePetWindowAnchorStateEvent,
  type PetWindowAnchorStateEvent,
} from '@wbfm/shared/pet';
import type { WindowAnchorSnapshot } from '../../../pet-sit/window-anchor';
import type { WindowEdgeTransitionEvent } from '../../../pet-sit/window-anchor/transition-events';
import { WindowAnchorStateEmitter } from '../window-anchor-state-emitter';

function snapshot(overrides: Partial<WindowAnchorSnapshot> = {}): WindowAnchorSnapshot {
  return {
    status: 'attached', reason: null, anchorGeneration: 1, petWindowGeneration: 1,
    hwnd: 7, edge: 'top', offsetDip: { x: 20, y: 0 }, movementId: 'sit-1-2',
    coordinateVersion: { displayId: 'd1', scaleFactor: 1.5, geometryVersion: 1 },
    retries: 0, identityVerified: true,
    lastBounds: { x: 320, y: 500, width: 270, height: 480 },
    targetBounds: { x: 330, y: 500, width: 270, height: 480 },
    ...overrides,
  };
}

function transition(overrides: Partial<WindowEdgeTransitionEvent> = {}): WindowEdgeTransitionEvent {
  return {
    status: 'transitioning', reason: null, edge: 'top', movementId: 'transition-1-1',
    petWindowGeneration: 1, anchorGeneration: 2, stepIndex: 0, stepCount: 2,
    actualBounds: { x: 100, y: 500, width: 270, height: 480 },
    targetBounds: { x: 160, y: 500, width: 270, height: 480 },
    timestamp: 1000,
    ...overrides,
  };
}

function setup(nowStart = 1000) {
  let now = nowStart;
  const sent: PetWindowAnchorStateEvent[] = [];
  const emitter = new WindowAnchorStateEmitter({ send: (e) => sent.push(e), now: () => now });
  return {
    emitter, sent,
    setNow: (next: number) => { now = next; },
    advance: (ms: number) => { now += ms; },
  };
}

describe('v7.11 Task 3：锚点/转场状态发射器（只发合法载荷，速度/代际处理）', () => {
  it('快照转事件：状态/原因/边缘/接触参数/实际与目标速度/movementId/generation 齐全且可解析', () => {
    const h = setup();
    const first = h.emitter.emitSnapshot(snapshot());
    expect(first).toMatchObject({
      status: 'attached', reason: null, edge: 'top',
      contact: { offsetX: 20, offsetY: 0, contactToleranceDip: 8 },
      actualSpeedDip: 0, targetSpeedDip: 200,
      movementId: 'sit-1-2', petWindowGeneration: 1, anchorGeneration: 1, timestamp: 1000,
    });
    expect(parsePetWindowAnchorStateEvent(h.sent[0])).toEqual(first);
    // 50ms 移动 30 DIP → 600 DIP/s
    h.advance(50);
    const moving = h.emitter.emitSnapshot(snapshot({
      lastBounds: { x: 350, y: 500, width: 270, height: 480 },
      targetBounds: { x: 370, y: 500, width: 270, height: 480 },
    }));
    expect(moving).toMatchObject({ actualSpeedDip: 600, targetSpeedDip: 400 });

    const detached = h.emitter.emitSnapshot(snapshot({
      status: 'detached', reason: 'window-closed', edge: null, offsetDip: null, movementId: null,
      lastBounds: { x: 350, y: 500, width: 270, height: 480 }, targetBounds: null,
    }));
    expect(detached).toMatchObject({
      status: 'detached', reason: 'window-closed', edge: null, contact: null,
      actualSpeedDip: 0, targetSpeedDip: 0, movementId: null,
    });
    expect(parsePetWindowAnchorStateEvent(h.sent.at(-1))).toEqual(detached);

    const paused = h.emitter.emitSnapshot(snapshot({ status: 'paused', reason: 'paused', movementId: null }));
    expect(paused).toMatchObject({ status: 'paused', reason: 'paused' });
    expect(parsePetWindowAnchorStateEvent(h.sent.at(-1))).not.toBeNull();
  });

  it('非法快照被共享 schema 拒绝且不发送；未知原因降级为 stopped；idle 清空边缘/接触', () => {
    const h = setup();
    // attached 但缺 edge/contact 不合法
    expect(h.emitter.emitSnapshot(snapshot({ edge: null, offsetDip: null }))).toBeNull();
    expect(h.sent).toHaveLength(0);
    expect(h.emitter.emitSnapshot(snapshot({
      status: 'detached', reason: 'forged' as never, edge: null, offsetDip: null, movementId: null,
    }))).toMatchObject({ status: 'detached', reason: 'stopped' });
    expect(h.emitter.emitSnapshot(snapshot({
      status: 'idle', reason: null, edge: null, offsetDip: null, movementId: null,
      petWindowGeneration: 0, anchorGeneration: 0,
    }))).toMatchObject({ status: 'idle', edge: null, contact: null, anchorGeneration: 0 });
    expect(h.sent.every((e) => parsePetWindowAnchorStateEvent(e) !== null)).toBe(true);
  });

  it('转场事件：transitioning/attached/detached 均合法；速度超限夹到上限；新代际重置采样', () => {
    const h = setup(500);
    const start = h.emitter.emitTransition(transition({ timestamp: 500 }));
    expect(start).toMatchObject({
      status: 'transitioning', reason: null, edge: 'top',
      contact: { offsetX: 0, offsetY: 0, contactToleranceDip: 8 },
      movementId: 'transition-1-1', petWindowGeneration: 1, anchorGeneration: 2,
    });
    expect(parsePetWindowAnchorStateEvent(start)).toEqual(start);

    // 50ms 瞬移 100000 DIP：速度夹到冻结上限
    h.advance(50);
    const jump = h.emitter.emitTransition(transition({
      timestamp: 550, actualBounds: { x: 100100, y: 500, width: 270, height: 480 },
    }));
    expect(jump?.actualSpeedDip).toBe(PET_WINDOW_ANCHOR_MAX_SPEED_DIP);

    h.advance(50);
    const done = h.emitter.emitTransition(transition({
      status: 'attached', movementId: null, edge: 'top', timestamp: 600, stepIndex: 2,
      actualBounds: { x: 160, y: 500, width: 270, height: 480 },
      targetBounds: { x: 160, y: 500, width: 270, height: 480 },
    }));
    expect(done).toMatchObject({ status: 'attached', reason: null, movementId: null, targetSpeedDip: 0 });
    expect(parsePetWindowAnchorStateEvent(done)).toEqual(done);

    h.advance(50);
    const stopped = h.emitter.emitTransition(transition({
      status: 'detached', reason: 'user-takeover', movementId: null, timestamp: 650,
      actualBounds: { x: 160, y: 500, width: 270, height: 480 }, targetBounds: null,
    }));
    expect(stopped).toMatchObject({ status: 'detached', reason: 'user-takeover', movementId: null });
    expect(parsePetWindowAnchorStateEvent(stopped)).toEqual(stopped);

    // 新 petWindowGeneration 重置速度采样：不沿用上一代 bounds，首个事件速度 0
    h.advance(50);
    const nextGen = h.emitter.emitSnapshot(snapshot({
      petWindowGeneration: 2, anchorGeneration: 1, movementId: 'sit-2-1',
      lastBounds: { x: 900, y: 100, width: 270, height: 480 },
      targetBounds: { x: 900, y: 100, width: 270, height: 480 },
    }));
    expect(nextGen).toMatchObject({
      petWindowGeneration: 2, anchorGeneration: 1, actualSpeedDip: 0, targetSpeedDip: 0,
    });
    expect(parsePetWindowAnchorStateEvent(nextGen)).toEqual(nextGen);
  });

  it('非有限 bounds 不会产生非法速度；发送异常不影响返回值', () => {
    const sent: PetWindowAnchorStateEvent[] = [];
    const emitter = new WindowAnchorStateEmitter({
      send: (e) => { sent.push(e); throw new Error('send failed'); },
      now: () => 1000,
    });
    const emitted = emitter.emitSnapshot(snapshot({
      lastBounds: { x: Number.NaN, y: 0, width: 270, height: 480 },
      targetBounds: { x: Number.POSITIVE_INFINITY, y: 0, width: 270, height: 480 },
    }));
    expect(emitted).toMatchObject({ actualSpeedDip: 0, targetSpeedDip: 0 });
    expect(parsePetWindowAnchorStateEvent(emitted)).toEqual(emitted);
    expect(sent).toHaveLength(1);
    expect(emitter.emitSnapshot(null as never)).toBeNull();
    expect(emitter.emitTransition(null as never)).toBeNull();
  });
});
