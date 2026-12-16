import { describe, expect, it } from 'vitest';
import type { DisplayGeometry } from '@wbfm/shared/schemas';
import {
  convertPoint,
  convertRect,
  dipGlobalToPhysicalGlobal,
  imageToPhysicalDisplay,
  physicalGlobalToDipGlobal,
  physicalGlobalToDisplay,
  physicalDisplayToImage,
} from './display-geometry-math';

const secondary: DisplayGeometry = {
  displayId: 'screen-left', geometryVersion: 4, scaleFactor: 1.5,
  boundsPhysical: { x: -1920, y: 0, width: 1920, height: 1080 },
  workAreaPhysical: { x: -1920, y: 0, width: 1920, height: 1040 },
  // 模拟右侧主屏占 2560 DIP，左侧 150% 副屏位于其左侧；全局 DIP 原点由 OS/Electron 提供。
  boundsDip: { x: -1280, y: 0, width: 1280, height: 720 },
  isPrimary: false, observedAt: 1000,
};

const primary: DisplayGeometry = {
  ...secondary, displayId: 'screen-main', scaleFactor: 1,
  boundsPhysical: { x: 0, y: 0, width: 2560, height: 1440 },
  workAreaPhysical: { x: 0, y: 0, width: 2560, height: 1400 },
  boundsDip: { x: 0, y: 0, width: 2560, height: 1440 }, isPrimary: true,
};

const secondary125: DisplayGeometry = {
  ...secondary, displayId: 'screen-left-125', scaleFactor: 1.25,
  boundsPhysical: { x: -1600, y: 0, width: 1600, height: 900 },
  workAreaPhysical: { x: -1600, y: 0, width: 1600, height: 860 },
  boundsDip: { x: -1280, y: 0, width: 1280, height: 720 },
};

const image = {
  sourceRect: { x: 120, y: 80, width: 1600, height: 900 },
  imageScale: 0.5, imageWidth: 800, imageHeight: 450, geometryVersion: 4,
};

function closePoint(actual: { x: number; y: number }, expected: { x: number; y: number }, tolerance = 1e-6): void {
  expect(actual.x).toBeCloseTo(expected.x, 5);
  expect(actual.y).toBeCloseTo(expected.y, 5);
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(tolerance);
}

describe('display geometry math', () => {
  it('uses the physical origin of a negative-x secondary display', () => {
    const global = { x: -900, y: 120 };
    expect(physicalGlobalToDisplay(global, secondary)).toEqual({ x: 1020, y: 120 });
    const dip = physicalGlobalToDipGlobal(global, secondary);
    expect(dip).toEqual({ x: -600, y: 80 });
    closePoint(dipGlobalToPhysicalGlobal(dip, secondary), global);
  });

  it('does not share one scale factor across mixed-DPI displays', () => {
    const point = { x: 120, y: 90 };
    const leftDip = physicalGlobalToDipGlobal(point, secondary);
    const mainDip = physicalGlobalToDipGlobal(point, primary);
    expect(leftDip.x).toBe(-1280 + (120 + 1920) / 1.5);
    expect(mainDip).toEqual(point);
    expect(leftDip).not.toEqual(mainDip);
  });

  it('round-trips global/display/DIP within one physical pixel', () => {
    for (const display of [primary, secondary]) {
      for (const point of [
        { x: display.boundsPhysical.x + 1, y: 2 },
        { x: display.boundsPhysical.x + 777.25, y: 333.5 },
        { x: display.boundsPhysical.x + display.boundsPhysical.width - 1, y: 900 },
      ]) {
        const local = convertPoint(point, 'physicalGlobal', 'physicalInDisplay', display);
        const dip = convertPoint(point, 'physicalGlobal', 'dipGlobal', display);
        closePoint(convertPoint(local, 'physicalInDisplay', 'physicalGlobal', display), point);
        closePoint(convertPoint(dip, 'dipGlobal', 'physicalGlobal', display), point);
      }
    }
  });

  it('maps cropped/resized image pixels back to source physical pixels', () => {
    const imagePoint = { x: 100, y: 50 };
    const source = imageToPhysicalDisplay(imagePoint, image);
    expect(source).toEqual({ x: 320, y: 180 });
    expect(physicalDisplayToImage(source, image)).toEqual(imagePoint);
    const global = convertPoint(imagePoint, 'image', 'physicalGlobal', secondary, image);
    expect(global).toEqual({ x: -1600, y: 180 });
    closePoint(convertPoint(global, 'physicalGlobal', 'image', secondary, image), imagePoint);
  });

  it('converts rectangles by corners and preserves positive dimensions', () => {
    const rect = { x: 100, y: 50, width: 40, height: 20 };
    const converted = convertRect(rect, 'image', 'physicalInDisplay', secondary, image);
    expect(converted).toEqual({ x: 320, y: 180, width: 80, height: 40 });
    const roundTrip = convertRect(converted, 'physicalInDisplay', 'image', secondary, image);
    expect(roundTrip).toEqual(rect);
  });

  it('125% 负原点屏点/矩形往返严格（方案 A 点容差，不含 Electron 舍入）', () => {
    for (const point of [
      { x: -1600, y: 0 },
      { x: -1501, y: 333 },
      { x: -17, y: 899 },
    ]) {
      const dip = convertPoint(point, 'physicalGlobal', 'dipGlobal', secondary125);
      closePoint(convertPoint(dip, 'dipGlobal', 'physicalGlobal', secondary125), point, 1);
      closePoint(convertPoint(point, 'physicalGlobal', 'dipGlobal', secondary125), dip, 1);
    }
    const rect = { x: -1500, y: 120, width: 320, height: 160 };
    const dipRect = convertRect(rect, 'physicalGlobal', 'dipGlobal', secondary125);
    expect(dipRect).toEqual({ x: -1200, y: 96, width: 256, height: 128 });
    const back = convertRect(dipRect, 'dipGlobal', 'physicalGlobal', secondary125);
    expect(back).toEqual(rect);
  });

  it('rejects missing image mapping, invalid scale and non-finite points', () => {
    expect(() => convertPoint({ x: 0, y: 0 }, 'image', 'physicalGlobal', secondary))
      .toThrowError('INVALID_IMAGE_MAPPING');
    expect(() => imageToPhysicalDisplay({ x: 0, y: 0 }, { ...image, imageScale: 0 }))
      .toThrowError('INVALID_IMAGE_MAPPING');
    expect(() => convertPoint({ x: Number.NaN, y: 0 }, 'dipGlobal', 'physicalGlobal', secondary))
      .toThrowError('OUTSIDE_DISPLAY');
    expect(() => convertPoint({ x: 0, y: 0 }, 'image', 'physicalGlobal', secondary,
      { ...image, geometryVersion: 3 })).toThrowError('GEOMETRY_STALE');
  });
});
