import { describe, expect, it } from 'vitest';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import {
  projectIndicatorGeometry,
  resolveIndicatorPromptPlacement,
  type IndicatorRect,
} from '../indicator-geometry';

const context: PetSpatialContext = {
  windowGeneration: 3,
  x: 100,
  y: 100,
  width: 270,
  height: 480,
  displayId: 'd1',
  geometryVersion: 7,
  scaleFactor: 1.5,
  observedAt: 1000,
};
const viewport = { width: 270, height: 480 };
const baseRect = {
  space: 'dipGlobal' as const,
  x: 200,
  y: 250,
  width: 120,
  height: 80,
  displayId: 'd1',
  scaleFactor: 1.5,
  geometryVersion: 7,
  observedAt: 1000,
};

function overlaps(a: IndicatorRect, b: IndicatorRect): boolean {
  return Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) &&
    Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
}

describe('v7.9 Task 6 指示几何投影（pet 窗口安全裁剪）', () => {
  it('dipGlobal 目标映射为窗口本地 CSS 框/标记/引线，并校验 display 几何', () => {
    const geometry = projectIndicatorGeometry({ rect: baseRect, viewport, context });
    expect(geometry).toMatchObject({
      frame: { x: 100, y: 150, width: 120, height: 80 },
      marker: { x: 160, y: 190, side: 'center' },
      clipped: false,
    });
    expect(geometry?.leader).toMatchObject({ x1: 135, y1: 480 * 0.55, x2: 160, y2: 190 });
    expect(geometry?.leader!.x1).toBeCloseTo(135);

    const scaled = projectIndicatorGeometry({
      rect: { ...baseRect, x: 100, y: 200, width: 100, height: 50 },
      viewport,
      context: { ...context, x: 0, y: 0, width: 540, height: 960 },
    });
    expect(scaled?.frame).toEqual({ x: 50, y: 100, width: 50, height: 25 });
  });

  it('部分出窗裁剪为可见交集；完全在窗口外仅给边缘标记与引线，不生成假框', () => {
    const partial = projectIndicatorGeometry({
      rect: { ...baseRect, x: 300, y: 100, width: 100, height: 60 },
      viewport,
      context,
    });
    expect(partial?.clipped).toBe(true);
    expect(partial?.frame).toEqual({ x: 200, y: 0, width: 70, height: 60 });

    const outside = projectIndicatorGeometry({
      rect: { ...baseRect, x: 1000, y: 100, width: 100, height: 60 },
      viewport,
      context,
    });
    expect(outside?.frame).toBeNull();
    expect(outside?.clipped).toBe(true);
    expect(outside?.marker).toEqual({ x: 262, y: 30, side: 'right' });
    expect(outside?.leader).toMatchObject({ x2: 262, y2: 30 });

    const bottomOutside = projectIndicatorGeometry({
      rect: { ...baseRect, x: 200, y: 900, width: 60, height: 100 },
      viewport,
      context,
    });
    expect(bottomOutside?.frame).toBeNull();
    expect(bottomOutside?.marker?.side).toBe('bottom');
    expect(bottomOutside?.marker?.y).toBe(480 - 8);
  });

  it('显示代际/scale/坐标空间不匹配或输入非法时 fail-closed 返回 null', () => {
    expect(projectIndicatorGeometry({ rect: baseRect, viewport, context: null })).toBeNull();
    expect(projectIndicatorGeometry({ rect: null, viewport, context })).toBeNull();
    expect(projectIndicatorGeometry({
      rect: { ...baseRect, displayId: 'd2' }, viewport, context,
    })).toBeNull();
    expect(projectIndicatorGeometry({
      rect: { ...baseRect, geometryVersion: 6 }, viewport, context,
    })).toBeNull();
    expect(projectIndicatorGeometry({
      rect: { ...baseRect, scaleFactor: 2 }, viewport, context,
    })).toBeNull();
    expect(projectIndicatorGeometry({
      rect: { ...baseRect, space: 'physicalGlobal' as never }, viewport, context,
    })).toBeNull();
    expect(projectIndicatorGeometry({
      rect: { ...baseRect, width: 0 }, viewport, context,
    })).toBeNull();
    expect(projectIndicatorGeometry({
      rect: baseRect, viewport: { width: 0, height: 480 }, context,
    })).toBeNull();
    expect(projectIndicatorGeometry({
      rect: baseRect, viewport, context: { ...context, x: Number.NaN },
    })).toBeNull();
  });
});

describe('v7.9 Task 6 确认提示安全落位', () => {
  it('默认避开目标：优先选择与可见目标框零重叠的槽位', () => {
    const free = resolveIndicatorPromptPlacement({ viewport, avoid: null });
    expect(free).toMatchObject({ x: 17, y: 364, width: 236, height: 108, slot: 'bottom', overlapsTarget: false });

    const avoidBottom: IndicatorRect = { x: 20, y: 360, width: 200, height: 100 };
    const placed = resolveIndicatorPromptPlacement({ viewport, avoid: avoidBottom });
    expect(placed).not.toBeNull();
    expect(placed?.overlapsTarget).toBe(false);
    expect(placed?.slot).toBe('top');
    expect(overlaps(placed!, avoidBottom)).toBe(false);

    const avoidTop: IndicatorRect = { x: 20, y: 10, width: 200, height: 100 };
    const bottom = resolveIndicatorPromptPlacement({ viewport, avoid: avoidTop });
    expect(bottom?.slot).toBe('bottom');
    expect(overlaps(bottom!, avoidTop)).toBe(false);
  });

  it('候选列表高度随候选数增长且底部按钮保持在 270×480 视口内；目标覆盖整个窗口时取最小重叠并显式标记（边界）', () => {
    const one = resolveIndicatorPromptPlacement({ viewport, avoid: null, candidateCount: 1 });
    expect(one?.height).toBe(96 + 42);
    const withCandidates = resolveIndicatorPromptPlacement({ viewport, avoid: null, candidateCount: 2 });
    expect(withCandidates?.height).toBe(96 + 2 * 42 + 4);
    expect(withCandidates!.y + withCandidates!.height).toBeLessThanOrEqual(480 - 8 + 1e-6);
    for (const count of [1, 2, 5, 8]) {
      const placed = resolveIndicatorPromptPlacement({ viewport, avoid: null, candidateCount: count });
      expect(placed).not.toBeNull();
      expect(placed!.y).toBeGreaterThanOrEqual(8);
      expect(placed!.y + placed!.height).toBeLessThanOrEqual(480 - 8 + 1e-6);
    }
    expect(resolveIndicatorPromptPlacement({ viewport, avoid: null, candidateCount: 8 })?.height).toBe(96 + 160);

    const full: IndicatorRect = { x: 0, y: 0, width: 270, height: 480 };
    const fallback = resolveIndicatorPromptPlacement({ viewport, avoid: full });
    expect(fallback?.overlapsTarget).toBe(true);
    expect(fallback?.x).toBeGreaterThanOrEqual(8);
    expect(fallback!.x + fallback!.width).toBeLessThanOrEqual(270 - 8 + 1e-6);
    expect(fallback!.y + fallback!.height).toBeLessThanOrEqual(480 - 8 + 1e-6);

    expect(resolveIndicatorPromptPlacement({ viewport: { width: 0, height: 480 } })).toBeNull();
    expect(resolveIndicatorPromptPlacement({ viewport: { width: Number.NaN, height: 480 } })).toBeNull();
  });
});
