import { describe, expect, it } from 'vitest';
import type { WindowInfo } from '@wbfm/shared/schemas';
import { selectObservationWindow, selectUiaObservationElement, uiaElementObservationTarget, windowObservationTarget } from './observation';

const spatialRect = {
  space: 'dipGlobal' as const, x: -400, y: 20, width: 800, height: 600,
  displayId: 'left', scaleFactor: 1.5, geometryVersion: 3, observedAt: 1000,
};
function win(handle: string, title = '记事本'): WindowInfo {
  return { handle, title, processName: 'notepad', rect: { x: 0, y: 0, width: 800, height: 600 },
    spatialRect, isForeground: false };
}

const uiaElement = {
  name: '保存', controlType: 'Button', automationId: 'save', rect: { x: 0, y: 0, width: 20, height: 20 },
  spatialRect, interactable: true, windowHandle: '1234', processId: 42, runtimeId: '42.7.8',
};

describe('read-only UIA element observation', () => {
  it('同名多元素必须确认；唯一且身份/坐标完整才可生成只读目标', () => {
    expect(selectUiaObservationElement([uiaElement, { ...uiaElement, runtimeId: '42.7.9' }], { name: '保存' }).status)
      .toBe('needs_confirmation');
    const selected = selectUiaObservationElement([uiaElement], { name: '保存', controlType: 'button' });
    expect(selected.status).toBe('unique');
    const target = uiaElementObservationTarget(uiaElement, { targetId: 'save', generation: 1, now: 1200 });
    expect(target).toMatchObject({ actionable: false, verificationState: 'verified',
      providerIdentity: { uiaPath: '42.7.8', processId: 42, windowHandle: '1234' } });
  });

  it('空白查询、非法 PID 和截断结果不能判唯一；Edit 不伪装 button', () => {
    expect(selectUiaObservationElement([uiaElement], { name: ' ' }).status).toBe('unavailable');
    const badPid = selectUiaObservationElement([{ ...uiaElement, processId: 0 }], { name: '保存' });
    expect(badPid.status).toBe('unavailable');
    if (badPid.status === 'unique') throw new Error('expected invalid pid');
    expect(badPid.reason).toBe('identity-missing');
    const truncated = selectUiaObservationElement([uiaElement], { name: '保存', totalNodes: 50 });
    expect(truncated.status).toBe('needs_confirmation');
    if (truncated.status === 'unique') throw new Error('expected truncation');
    expect(truncated.reason).toBe('result-truncated');
    expect(selectUiaObservationElement([uiaElement], {
      name: '保存', totalNodes: 50, truncated: false,
    }).status).toBe('unique');
    expect(selectUiaObservationElement([uiaElement], {
      name: '保存', totalNodes: 1, truncated: true,
    })).toMatchObject({ status: 'needs_confirmation', reason: 'result-truncated' });
    const edit = { ...uiaElement, controlType: 'Edit' };
    const target = uiaElementObservationTarget(edit, { targetId: 'e', generation: 1, now: 1 });
    expect(target?.kind).toBe('text');
  });

  it('缺 RuntimeId/PID/HWND/spatialRect 均不能伪装成可信元素目标', () => {
    for (const patch of [{ runtimeId: undefined }, { processId: undefined }, { windowHandle: undefined },
      { spatialRect: null }]) {
      const element = { ...uiaElement, ...patch };
      expect(uiaElementObservationTarget(element, { targetId: 't', generation: 1, now: 1 })).toBeNull();
      expect(selectUiaObservationElement([element], { name: '保存' }).status).toBe('unavailable');
    }
  });
});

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
