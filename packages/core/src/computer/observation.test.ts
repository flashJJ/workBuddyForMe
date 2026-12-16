import { describe, expect, it } from 'vitest';
import type { WindowInfo } from '@wbfm/shared/schemas';
import { selectObservationWindow, windowObservationTarget } from './observation';

const spatialRect = {
  space: 'dipGlobal' as const, x: -400, y: 20, width: 800, height: 600,
  displayId: 'left', scaleFactor: 1.5, geometryVersion: 3, observedAt: 1000,
};
function win(handle: string, title = '记事本'): WindowInfo {
  return { handle, title, processName: 'notepad', rect: { x: 0, y: 0, width: 800, height: 600 },
    spatialRect, isForeground: false };
}

describe('read-only window observation', () => {
  it('标题唯一才选择；同名多候选要求确认，空结果 unavailable', () => {
    expect(selectObservationWindow([win('1')], '记事').status).toBe('unique');
    const ambiguous = selectObservationWindow([win('1'), win('2')], '记事');
    expect(ambiguous.status).toBe('needs_confirmation');
    expect(ambiguous.candidates).toHaveLength(2);
    expect(selectObservationWindow([win('1')], '不存在').status).toBe('unavailable');
    expect(selectObservationWindow([win('1')], ' ').status).toBe('unavailable');
  });

  it('窗口目标保留 HWND/PID/坐标代际，但永远 actionable=false', () => {
    const target = windowObservationTarget(win('0xABC'), {
      targetId: 'target-window', generation: 2, now: 1200, processId: 42,
    });
    expect(target).toMatchObject({
      verificationState: 'verified', actionable: false, kind: 'window',
      providerIdentity: { provider: 'uia', windowHandle: '0xABC', processId: 42, uiaPath: 'window' },
      targetRect: { space: 'dipGlobal', displayId: 'left', geometryVersion: 3 },
    });
  });

  it('缺 PID、缺 spatialRect、image 坐标不伪造窗口目标', () => {
    expect(windowObservationTarget(win('1'), { targetId: 't', generation: 1, now: 1, processId: 0 })).toBeNull();
    expect(windowObservationTarget({ ...win('1'), spatialRect: null },
      { targetId: 't', generation: 1, now: 1, processId: 42 })).toBeNull();
    expect(windowObservationTarget({ ...win('1'), spatialRect: { ...spatialRect, space: 'image' } as never },
      { targetId: 't', generation: 1, now: 1, processId: 42 })).toBeNull();
  });
});
