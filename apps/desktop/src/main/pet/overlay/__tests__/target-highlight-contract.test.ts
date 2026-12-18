import { describe, expect, it } from 'vitest';
import {
  resolveTargetHighlightState,
  type TargetHighlightState,
} from '../target-highlight-contract';

const DISPLAY = { x: 0, y: 0, width: 1920, height: 1080 };

function state(overrides: Partial<TargetHighlightState> = {}): TargetHighlightState {
  return {
    displayBoundsDip: DISPLAY,
    targetRectDip: { x: 100, y: 120, width: 300, height: 200 },
    ...overrides,
  };
}

describe('目标框状态契约', () => {
  it('接受合法 DIP 状态并生成窗口本地矩形', () => {
    const resolved = resolveTargetHighlightState(state({ tone: 'uncertain' }));
    expect(resolved).toEqual({
      status: 'visible',
      displayBoundsDip: DISPLAY,
      view: {
        targetRect: { left: 100, top: 120, width: 300, height: 200 },
        tone: 'uncertain',
        clipped: { left: false, top: false, right: false, bottom: false },
      },
    });
  });

  it('缺省 tone 归一为 default', () => {
    const resolved = resolveTargetHighlightState(state());
    expect(resolved.status).toBe('visible');
    if (resolved.status === 'visible') expect(resolved.view.tone).toBe('default');
  });

  it('支持负坐标副屏并裁剪部分越界目标', () => {
    const resolved = resolveTargetHighlightState({
      displayBoundsDip: { x: -1920, y: -100, width: 1920, height: 1080 },
      targetRectDip: { x: -2000, y: -200, width: 300, height: 300 },
    });
    expect(resolved.status).toBe('visible');
    if (resolved.status !== 'visible') return;
    expect(resolved.view.targetRect).toEqual({ left: 0, top: 0, width: 220, height: 200 });
    expect(resolved.view.clipped).toEqual({ left: true, top: true, right: false, bottom: false });
  });

  it('显示器 bounds 取整归一', () => {
    const resolved = resolveTargetHighlightState({
      displayBoundsDip: { x: 0.4, y: 0.6, width: 1919.6, height: 1079.4 },
      targetRectDip: { x: 10, y: 20, width: 100, height: 50 },
    });
    expect(resolved.status).toBe('visible');
    if (resolved.status !== 'visible') return;
    expect(resolved.displayBoundsDip).toEqual({ x: 0, y: 1, width: 1920, height: 1079 });
    expect(resolved.view.targetRect).toEqual({ left: 10, top: 19, width: 100, height: 50 });
  });

  it('完全越界或仅贴边时隐藏', () => {
    for (const targetRectDip of [
      { x: 2000, y: 100, width: 100, height: 100 },
      { x: -100, y: 0, width: 50, height: 10 },
      { x: 1920, y: 0, width: 10, height: 10 },
    ]) {
      const resolved = resolveTargetHighlightState({ displayBoundsDip: DISPLAY, targetRectDip });
      expect(resolved.status).toBe('hidden');
    }
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['零宽', 0],
    ['负高', -10],
    ['字符串', '10' as unknown as number],
  ])('拒绝非法矩形数值：%s', (_label, badValue) => {
    expect(
      resolveTargetHighlightState(state({ targetRectDip: { x: 0, y: 0, width: badValue, height: 10 } })).status,
    ).toBe('invalid');
    expect(
      resolveTargetHighlightState(state({ displayBoundsDip: { x: 0, y: 0, width: 100, height: badValue } })).status,
    ).toBe('invalid');
  });

  it('拒绝缺失字段、非对象与非法 tone', () => {
    expect(resolveTargetHighlightState(null).status).toBe('invalid');
    expect(resolveTargetHighlightState([]).status).toBe('invalid');
    expect(resolveTargetHighlightState({ displayBoundsDip: DISPLAY }).status).toBe('invalid');
    expect(resolveTargetHighlightState({ targetRectDip: DISPLAY }).status).toBe('invalid');
    expect(resolveTargetHighlightState({ ...state(), tone: 'danger' }).status).toBe('invalid');
    expect(
      resolveTargetHighlightState(state({ targetRectDip: { x: 0, y: 0, width: 10 } as never })).status,
    ).toBe('invalid');
  });

  it('拒绝所有额外字段与隐私字段（不读取内容）', () => {
    const privacy = ['title', 'text', 'path', 'handle', 'handleHex', 'pid', 'windowTitle', 'url', 'label'];
    for (const key of privacy) {
      const raw = { ...state(), [key]: 'secret-value' };
      expect(resolveTargetHighlightState(raw).status, key).toBe('invalid');
    }
    const extraRect = { ...state(), targetRectDip: { x: 0, y: 0, width: 10, height: 10, title: 'secret' } };
    expect(resolveTargetHighlightState(extraRect).status).toBe('invalid');
    const symbolExtra = { ...state(), [Symbol('title')]: 'secret' };
    expect(resolveTargetHighlightState(symbolExtra).status).toBe('invalid');
  });

  it('拒绝超大坐标与读取属性抛错的恶意对象（不外抛）', () => {
    expect(
      resolveTargetHighlightState(state({ targetRectDip: { x: 1e9, y: 0, width: 10, height: 10 } })).status,
    ).toBe('invalid');
    const throwing = {
      get displayBoundsDip(): never {
        throw new Error('boom');
      },
      get targetRectDip(): never {
        throw new Error('boom');
      },
    };
    expect(() => resolveTargetHighlightState(throwing)).not.toThrow();
    expect(resolveTargetHighlightState(throwing).status).toBe('invalid');
  });
});
