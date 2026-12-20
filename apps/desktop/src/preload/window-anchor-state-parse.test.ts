import { describe, expect, it } from 'vitest';
import { parseWindowAnchorStatePayload } from './window-anchor-state-parse';

function valid(): Record<string, unknown> {
  return {
    status: 'attached', reason: null, edge: 'top',
    contact: { offsetX: 20, offsetY: -480, contactToleranceDip: 8 },
    actualSpeedDip: 12.5, targetSpeedDip: 0, movementId: 'sit-1-2',
    petWindowGeneration: 1, anchorGeneration: 1, timestamp: 1000,
  };
}

describe('v7.11 Task 3：preload 白名单校验窗口锚点状态（TR-3.3）', () => {
  it('接受合法 attached/transitioning/detached/idle/paused 载荷并剥离未声明字段', () => {
    expect(parseWindowAnchorStatePayload(valid())).toEqual(valid());
    expect(parseWindowAnchorStatePayload({ ...valid(), status: 'transitioning', movementId: 'transition-1-1' }))
      .toMatchObject({ status: 'transitioning', movementId: 'transition-1-1' });
    expect(parseWindowAnchorStatePayload({
      ...valid(), status: 'detached', reason: 'user-takeover', edge: null, contact: null, movementId: null,
    })).toMatchObject({ status: 'detached', reason: 'user-takeover' });
    expect(parseWindowAnchorStatePayload({
      status: 'idle', reason: null, edge: null, contact: null,
      actualSpeedDip: 0, targetSpeedDip: 0, movementId: null,
      petWindowGeneration: 2, anchorGeneration: 0, timestamp: 0,
    })).toMatchObject({ status: 'idle', petWindowGeneration: 2, anchorGeneration: 0 });
    expect(parseWindowAnchorStatePayload({ ...valid(), status: 'paused', reason: 'paused', paused: true }))
      .toMatchObject({ status: 'paused', reason: 'paused', paused: true });
  });

  it('拒绝未知键/状态/原因/边缘、非有限数值、越界速度、非法接触、缺失或错误 generation', () => {
    const rejects: unknown[] = [
      null, undefined, 'attached', [], 42,
      { ...valid(), status: 'walking' },
      { ...valid(), reason: 'forged-reason' },
      { ...valid(), edge: 'bottom' },
      { ...valid(), extra: true },
      { ...valid(), actualSpeedDip: Number.NaN },
      { ...valid(), actualSpeedDip: -1 },
      { ...valid(), actualSpeedDip: 6001 },
      { ...valid(), targetSpeedDip: Number.POSITIVE_INFINITY },
      { ...valid(), movementId: '' },
      { ...valid(), movementId: '   ' },
      { ...valid(), movementId: 'x'.repeat(121) },
      { ...valid(), petWindowGeneration: -1 },
      { ...valid(), petWindowGeneration: 1.5 },
      { ...valid(), petWindowGeneration: '1' },
      { ...valid(), anchorGeneration: undefined },
      { ...valid(), timestamp: -1 },
      { ...valid(), paused: false },
      { ...valid(), contact: { offsetX: 1, offsetY: 2 } },
      { ...valid(), contact: { ...(valid().contact as object), extra: 1 } },
      { ...valid(), contact: { offsetX: 1, offsetY: 2, contactToleranceDip: 65 } },
      { ...valid(), status: 'attached', edge: null },
      { ...valid(), status: 'attached', contact: null },
      { ...valid(), status: 'attached', anchorGeneration: 0 },
      { ...valid(), status: 'transitioning', reason: 'stopped' },
      { ...valid(), status: 'detached', reason: null },
    ];
    for (const raw of rejects) expect(parseWindowAnchorStatePayload(raw)).toBeNull();
  });
});
