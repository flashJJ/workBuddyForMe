import { describe, expect, it } from 'vitest';
import type { WindowInfo } from '@wbfm/shared/schemas';
import {
  isObservationArea, selectObservationWindow, selectUiaObservationElement, spatialRectInArea,
  uiaElementObservationTarget, windowObservationTarget, type ObservationArea,
} from './observation';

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

const area: ObservationArea = { x: 0, y: 100, width: 50, height: 50, space: 'dipGlobal' };

describe('read-only observation area filter', () => {
  it('isObservationArea 拒绝非法类型/非正尺寸/额外字段/非匹配元数据', () => {
    expect(isObservationArea(area)).toBe(true);
    expect(isObservationArea({ ...area, displayId: 'left', geometryVersion: 3 })).toBe(true);
    const bad: unknown[] = [
      null, [], 'area',
      { ...area, width: 0 }, { ...area, height: -1 }, { ...area, x: Number.NaN },
      { ...area, y: Number.POSITIVE_INFINITY }, { ...area, space: 'image' },
      { ...area, space: 'physicalInDisplay' }, { ...area, extra: 1 },
      { ...area, displayId: '' }, { ...area, displayId: ' left' }, { ...area, displayId: 7 },
      { ...area, geometryVersion: -1 }, { ...area, geometryVersion: 1.5 },
    ];
    for (const value of bad) expect(isObservationArea(value)).toBe(false);
  });

  it('spatialRectInArea 只在同 space、display/geometry 匹配且严格相交时命中', () => {
    const rect = {
      space: 'physicalGlobal' as const, x: 100, y: 100, width: 50, height: 50,
      displayId: 'd1', scaleFactor: 1, geometryVersion: 2, observedAt: 1,
    };
    const probe: ObservationArea = { x: 0, y: 0, width: 1000, height: 1000, space: 'physicalGlobal' };
    expect(spatialRectInArea(rect, probe)).toBe(true);
    expect(spatialRectInArea(rect, { ...probe, x: 149, y: 149, width: 10, height: 10 })).toBe(true);
    expect(spatialRectInArea(rect, { ...probe, x: 150, y: 100, width: 10, height: 10 })).toBe(false);
    expect(spatialRectInArea(rect, { ...probe, x: 0, y: 0, width: 100, height: 100 })).toBe(false);
    expect(spatialRectInArea(rect, { ...probe, space: 'dipGlobal' })).toBe(false);
    expect(spatialRectInArea(rect, { ...probe, displayId: 'd2' })).toBe(false);
    expect(spatialRectInArea(rect, { ...probe, geometryVersion: 3 })).toBe(false);
    expect(spatialRectInArea(null, probe)).toBe(false);
    expect(spatialRectInArea({ ...rect, space: 'image', imageWidth: 10, imageHeight: 10,
      sourceRect: { x: 0, y: 0, width: 10, height: 10 } } as never, probe)).toBe(false);
  });

  it('窗口区域筛选：同标题按相交缩小为唯一；不相交/缺矩形/非法区域 fail-closed', () => {
    const other = { ...win('2'), spatialRect: { ...spatialRect, x: 1000 } };
    const narrowed = selectObservationWindow([win('1'), other], '记事', area);
    expect(narrowed.status).toBe('unique');
    if (narrowed.status !== 'unique') throw new Error('expected unique');
    expect(narrowed.window.handle).toBe('1');

    expect(selectObservationWindow([other], '记事', area)).toMatchObject({
      status: 'unavailable', reason: 'outside-area', candidates: [],
    });
    expect(selectObservationWindow([{ ...win('1'), spatialRect: null }], '记事', area))
      .toMatchObject({ status: 'unavailable', reason: 'outside-area' });
    expect(selectObservationWindow([win('1')], '记事', { ...area, displayId: 'right' }).status)
      .toBe('unavailable');
    expect(selectObservationWindow([win('1')], '记事', { ...area, geometryVersion: 4 }).status)
      .toBe('unavailable');
    expect(selectObservationWindow([win('1')], '记事', { ...area, space: 'physicalGlobal' }).status)
      .toBe('unavailable');
    expect(selectObservationWindow([win('1')], '记事', { ...area, width: 0 })).toMatchObject({
      status: 'unavailable', reason: 'invalid-query', candidates: [],
    });
  });

  it('UIA 区域+名称/类型组合筛选；空结果/不同 space/缺矩形/非法区域明确区分，截断与身份不回退', () => {
    const hitSpot = { ...spatialRect, x: 0, y: 0, width: 100, height: 200 };
    const elementAt = (patch: Record<string, unknown> = {}) => ({
      ...uiaElement, spatialRect: hitSpot, ...patch,
    });
    expect(selectUiaObservationElement([elementAt()], {
      name: '保存', controlType: 'button', area,
    }).status).toBe('unique');
    expect(selectUiaObservationElement([elementAt({ spatialRect: { ...hitSpot, x: 500, y: 500 } })], {
      name: '保存', area,
    })).toMatchObject({ status: 'unavailable', reason: 'outside-area', candidates: [] });
    expect(selectUiaObservationElement([elementAt({ spatialRect: null })], { name: '保存', area }))
      .toMatchObject({ status: 'unavailable', reason: 'outside-area' });
    expect(selectUiaObservationElement([elementAt({ spatialRect: { ...hitSpot, space: 'physicalGlobal' } })], {
      name: '保存', area,
    }).status).toBe('unavailable');
    expect(selectUiaObservationElement([elementAt()], {
      name: '保存', controlType: 'edit', area,
    })).toMatchObject({ status: 'unavailable', reason: 'empty', candidates: [] });
    expect(selectUiaObservationElement([elementAt()], {
      name: '保存', area: { ...area, width: -1 },
    })).toMatchObject({ status: 'unavailable', reason: 'invalid-query' });
    expect(selectUiaObservationElement([elementAt()], {
      name: '保存', area, totalNodes: 50, truncated: true,
    })).toMatchObject({ status: 'needs_confirmation', reason: 'result-truncated' });
    expect(selectUiaObservationElement([elementAt({ runtimeId: undefined })], {
      name: '保存', area,
    })).toMatchObject({ status: 'unavailable', reason: 'identity-missing' });
  });
});

describe('read-only ambiguous candidate ordering', () => {
  it('同名窗口候选按前台优先、rect y/x、句柄排序，与输入顺序无关', () => {
    const back1 = { ...win('200'), isForeground: false, rect: { x: 10, y: 10, width: 100, height: 100 } };
    const back2 = { ...win('100'), isForeground: false, rect: { x: 10, y: 10, width: 100, height: 100 } };
    const back3 = { ...win('300'), isForeground: false, rect: { x: 5, y: 40, width: 100, height: 100 } };
    const front = { ...win('900'), isForeground: true, rect: { x: 50, y: 90, width: 100, height: 100 } };
    for (const input of [
      [back1, back2, back3, front],
      [front, back3, back2, back1],
    ]) {
      const plan = selectObservationWindow(input, '记事');
      expect(plan.status).toBe('needs_confirmation');
      if (plan.status !== 'needs_confirmation') throw new Error('expected ambiguous');
      expect(plan.candidates.map((item) => item.handle)).toEqual(['900', '100', '200', '300']);
    }
  });

  it('同名 UIA 候选按 rect y/x、runtimeId 稳定排序且不降为 unique', () => {
    const make = (runtimeId: string, x: number, y: number) => ({
      ...uiaElement, runtimeId, rect: { x, y, width: 20, height: 20 },
    });
    const input = [make('42.7.9', 30, 10), make('42.7.7', 10, 20), make('42.7.8', 30, 10)];
    for (const elements of [input, [...input].reverse()]) {
      const plan = selectUiaObservationElement(elements, { name: '保存' });
      expect(plan.status).toBe('needs_confirmation');
      if (plan.status !== 'needs_confirmation') throw new Error('expected ambiguous');
      expect(plan.reason).toBe('ambiguous-name');
      expect(plan.candidates.map((item) => item.runtimeId)).toEqual(['42.7.8', '42.7.9', '42.7.7']);
    }
  });
});

describe('read-only observation custom-drawn / virtualized / offscreen fail-closed', () => {
  it('自绘 UI 即使存在同名节点也返回 custom-drawn，不生成目标', () => {
    expect(selectUiaObservationElement([uiaElement], { name: '保存', customDrawn: true }))
      .toMatchObject({ status: 'unavailable', reason: 'custom-drawn', candidates: [] });
    expect(selectUiaObservationElement([], { name: '保存', customDrawn: true }))
      .toMatchObject({ status: 'unavailable', reason: 'custom-drawn', candidates: [] });
    expect(selectUiaObservationElement([{ ...uiaElement, name: '文档', controlType: 'Document' }],
      { name: '文档', controlType: 'document' }).status).toBe('unique');
  });

  it('无匹配时按虚拟化/离屏节点计数区分 reason，普通空树仍为 empty', () => {
    expect(selectUiaObservationElement([], { name: '保存', virtualizedNodes: 2, offscreenNodes: 3 }))
      .toMatchObject({ status: 'unavailable', reason: 'virtualized', candidates: [] });
    expect(selectUiaObservationElement([], { name: '保存', offscreenNodes: 3 }))
      .toMatchObject({ status: 'unavailable', reason: 'offscreen', candidates: [] });
    expect(selectUiaObservationElement([], { name: '保存' }))
      .toMatchObject({ status: 'unavailable', reason: 'empty', candidates: [] });
  });

  it('仅命中离屏/虚拟化占位项时返回不可用；混有可见项时忽略隐藏项', () => {
    const offscreen = { ...uiaElement, runtimeId: '42.7.10', isOffscreen: true };
    const virtualized = { ...uiaElement, runtimeId: '42.7.11', virtualized: true };
    expect(selectUiaObservationElement([offscreen], { name: '保存' }))
      .toMatchObject({ status: 'unavailable', reason: 'offscreen', candidates: [] });
    expect(selectUiaObservationElement([virtualized], { name: '保存' }))
      .toMatchObject({ status: 'unavailable', reason: 'virtualized', candidates: [] });
    expect(selectUiaObservationElement([virtualized, offscreen], { name: '保存' }))
      .toMatchObject({ status: 'unavailable', reason: 'virtualized' });
    const plan = selectUiaObservationElement([offscreen, uiaElement], { name: '保存' });
    expect(plan.status).toBe('unique');
    if (plan.status === 'unique') expect(plan.element.runtimeId).toBe('42.7.8');
  });

  it('非法树信号类型/负计数返回 invalid-query', () => {
    const bad: Array<Record<string, unknown>> = [
      { customDrawn: 'yes' }, { offscreenNodes: -1 }, { offscreenNodes: 1.5 },
      { virtualizedNodes: Number.NaN }, { virtualizedNodes: '2' },
    ];
    for (const patch of bad) {
      expect(selectUiaObservationElement([uiaElement], { name: '保存', ...patch } as never))
        .toMatchObject({ status: 'unavailable', reason: 'invalid-query', candidates: [] });
    }
  });
});
