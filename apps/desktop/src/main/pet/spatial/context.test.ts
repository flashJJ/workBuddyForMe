import { describe, expect, it } from 'vitest';
import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import { readPetSpatialContext } from './context';

const geometry: DisplayGeometrySnapshot = {
  geometryVersion: 4, observedAt: 1000,
  displays: [{
    displayId: 'left', geometryVersion: 4, scaleFactor: 1.5, isPrimary: false,
    boundsPhysical: { x: -2560, y: 0, width: 2560, height: 1440 },
    workAreaPhysical: { x: -2560, y: 0, width: 2560, height: 1400 },
    boundsDip: { x: -1707, y: 0, width: 1707, height: 960 }, observedAt: 1000,
  }],
};
const win = { getBounds: () => ({ x: -400, y: 500, width: 270, height: 480 }) };

describe('readPetSpatialContext', () => {
  it('保留负 DIP 原点、窗口代际与显示版本', () => {
    expect(readPetSpatialContext({ win, windowGeneration: 3, geometry, displayId: 'left', now: 1200 }))
      .toMatchObject({ x: -400, y: 500, displayId: 'left', geometryVersion: 4,
        windowGeneration: 3, scaleFactor: 1.5, observedAt: 1200 });
  });

  it('缺 registry、未知 display、版本不一致、销毁窗口或非法 bounds 均 fail closed', () => {
    expect(readPetSpatialContext({ win, windowGeneration: 1, displayId: 'left' })).toBeNull();
    expect(readPetSpatialContext({ win, windowGeneration: 1, geometry, displayId: 'main' })).toBeNull();
    expect(readPetSpatialContext({ win, windowGeneration: 1, geometry: { ...geometry, geometryVersion: 5 }, displayId: 'left' })).toBeNull();
    expect(readPetSpatialContext({ win: { ...win, isDestroyed: () => true }, windowGeneration: 1, geometry, displayId: 'left' })).toBeNull();
    expect(readPetSpatialContext({ win: { getBounds: () => ({ x: NaN, y: 0, width: 270, height: 480 }) }, windowGeneration: 1, geometry, displayId: 'left' })).toBeNull();
  });
});
