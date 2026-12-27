import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  captureObservationFrame,
  mapCaptureError,
  ObservationCaptureError,
  type ObservationCapturePort,
} from '../capture';
import { displayLocalPhysicalRegions, maskBitmapRegions } from '../capture-mask';
import type { ObservationCaptureDisplay } from '../contracts';

const display: ObservationCaptureDisplay = {
  displayId: '1',
  geometryVersion: 4,
  scaleFactor: 2,
  boundsDip: { x: 100, y: 50, width: 100, height: 80 },
  boundsPhysical: { x: 200, y: 100, width: 200, height: 160 },
  workAreaPhysical: { x: 200, y: 100, width: 200, height: 140 },
  physicalWidth: 200,
  physicalHeight: 160,
};

const smallDisplay: ObservationCaptureDisplay = {
  displayId: '1',
  geometryVersion: 4,
  scaleFactor: 2,
  boundsDip: { x: 0, y: 0, width: 2, height: 2 },
  boundsPhysical: { x: 0, y: 0, width: 4, height: 4 },
  workAreaPhysical: { x: 0, y: 0, width: 4, height: 4 },
  physicalWidth: 4,
  physicalHeight: 4,
};

function bitmapOf(width: number, height: number, fill = 200): Uint8Array {
  const bitmap = new Uint8Array(width * height * 4);
  bitmap.fill(fill);
  return bitmap;
}

describe('observation/capture-mask + capture（v7.67 M2）', () => {
  it('DIP 全局矩形换算为显示器局部物理区域并夹紧；越界丢弃', () => {
    const regions = displayLocalPhysicalRegions(
      display,
      [
        { x: 110, y: 60, width: 20, height: 10 },
        { x: 0, y: 0, width: 50, height: 50 },
        { x: 400, y: 400, width: 10, height: 10 },
      ],
      200,
      160,
    );
    expect(regions).toEqual([{ x: 20, y: 20, width: 40, height: 20 }]);
  });

  it('位图遮罩把区域内像素涂成不透明黑，区域外保持不变，越界夹紧', () => {
    const bitmap = bitmapOf(4, 4);
    const masked = maskBitmapRegions(bitmap, 4, 4, [
      { x: 1, y: 1, width: 2, height: 2 },
      { x: -2, y: -2, width: 3, height: 3 },
    ]);
    expect(masked).toBe(4 + 1);
    const pixel = (x: number, y: number) => [...bitmap.slice((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)];
    expect(pixel(1, 1)).toEqual([0, 0, 0, 255]);
    expect(pixel(2, 2)).toEqual([0, 0, 0, 255]);
    expect(pixel(0, 0)).toEqual([0, 0, 0, 255]);
    expect(pixel(3, 3)).toEqual([200, 200, 200, 200]);
    expect(maskBitmapRegions(new Uint8Array(4), 4, 4, [{ x: 0, y: 0, width: 1, height: 1 }])).toBe(0);
  });

  it('采集一帧：鼠标所在显示器、遮罩先于编码应用、帧仅内存不写盘', async () => {
    const writeSpy = vi.spyOn(fs, 'writeFileSync');
    const appendSpy = vi.spyOn(fs, 'appendFileSync');
    const encode = vi.fn((bitmap: Uint8Array, width: number, height: number) => ({
      imageBase64: Buffer.from(bitmap.slice(0, 4)).toString('base64'),
      width: width / 2,
      height: height / 2,
    }));
    const port: ObservationCapturePort = {
      getCursorDisplay: () => smallDisplay,
      grabBitmap: async () => ({ bitmap: bitmapOf(4, 4), width: 4, height: 4 }),
      // 窗口 DIP (0.5,0.5,0.5,0.5) 在 2x 屏 → 局部物理 (1,1,1,1)，对应 4x4 位图 (1,1) 像素
      getMaskRects: () => [{ x: 0.5, y: 0.5, width: 0.5, height: 0.5 }],
      encodeFrame: encode,
    };
    const frame = await captureObservationFrame(port, { timeoutMs: 500 });
    expect(encode).toHaveBeenCalledTimes(1);
    const encodedBitmap = encode.mock.calls[0]![0] as Uint8Array;
    expect(encodedBitmap.slice((1 * 4 + 1) * 4, (1 * 4 + 1) * 4 + 4)).toEqual(new Uint8Array([0, 0, 0, 255]));
    expect(frame).toEqual({
      imageBase64: expect.any(String),
      mimeType: 'image/png',
      width: 2,
      height: 2,
      sourceWidth: 4,
      sourceHeight: 4,
      originX: 0,
      originY: 0,
      scaleFactor: 0.5,
      displayId: '1',
      geometryVersion: 4,
    });
    expect(Object.keys(frame).sort()).toEqual([
      'displayId', 'geometryVersion', 'height', 'imageBase64', 'mimeType',
      'originX', 'originY', 'scaleFactor', 'sourceHeight', 'sourceWidth', 'width',
    ]);
    expect(writeSpy).not.toHaveBeenCalled();
    expect(appendSpy).not.toHaveBeenCalled();
    writeSpy.mockRestore();
    appendSpy.mockRestore();
  });

  it('权限拒绝/空图/超时分别映射为稳定 reason token', async () => {
    const base: ObservationCapturePort = {
      getCursorDisplay: () => smallDisplay,
      grabBitmap: async () => ({ bitmap: bitmapOf(4, 4), width: 4, height: 4 }),
      getMaskRects: () => [],
      encodeFrame: () => ({ imageBase64: 'x', width: 4, height: 4 }),
    };
    await expect(captureObservationFrame({
      ...base,
      grabBitmap: async () => { throw new Error('Screen capture permission denied'); },
    })).rejects.toMatchObject({ name: 'ObservationCaptureError', reason: 'permission-denied' });

    await expect(captureObservationFrame({
      ...base,
      grabBitmap: async () => null,
    })).rejects.toBeInstanceOf(ObservationCaptureError);

    await expect(captureObservationFrame({
      ...base,
      grabBitmap: () => new Promise(() => undefined),
    }, { timeoutMs: 5 })).rejects.toMatchObject({ reason: 'capture-timeout' });

    await expect(captureObservationFrame({
      ...base,
      getCursorDisplay: () => null,
    })).rejects.toMatchObject({ reason: 'capture-unavailable' });

    expect(mapCaptureError(new Error('ETIMEDOUT'))).toBe('capture-timeout');
    expect(mapCaptureError(new Error('not authorized to capture screen'))).toBe('permission-denied');
    expect(mapCaptureError(new Error('random failure'))).toBe('capture-unavailable');
  });
});
