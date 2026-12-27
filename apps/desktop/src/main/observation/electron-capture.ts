/** v7.67 M2：Electron 抓屏适配器（仅主进程加载；帧只在内存，不落盘/不写日志）。 */
import { desktopCapturer, nativeImage, screen, systemPreferences } from 'electron';
import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import { captureObservationFrame, ObservationCaptureError } from './capture';
import type { ObservationDisplayInfo, ObservationFramePayload, ObservationRect } from './contracts';

export interface ElectronObservationCaptureDeps {
  readGeometry: () => DisplayGeometrySnapshot;
  getMaskRects: () => readonly ObservationRect[];
  timeoutMs?: number;
}

function cursorDisplay(geometry: DisplayGeometrySnapshot): {
  display: ObservationDisplayInfo & { physicalWidth: number; physicalHeight: number };
} | null {
  const electronDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const matched = geometry.displays.find((item) => item.displayId === String(electronDisplay.id));
  if (!matched) return null;
  return {
    display: {
      displayId: matched.displayId,
      geometryVersion: matched.geometryVersion,
      scaleFactor: matched.scaleFactor,
      boundsDip: matched.boundsDip,
      boundsPhysical: matched.boundsPhysical,
      workAreaPhysical: matched.workAreaPhysical,
      physicalWidth: Math.round(electronDisplay.size.width * electronDisplay.scaleFactor),
      physicalHeight: Math.round(electronDisplay.size.height * electronDisplay.scaleFactor),
    },
  };
}

/** 平台级屏幕权限预检（仅当系统提供该 API 时；拒绝/受限直接映射 permission-denied） */
function assertScreenPermission(): void {
  try {
    const status = systemPreferences.getMediaAccessStatus?.('screen');
    if (status === 'denied' || status === 'restricted') {
      throw new ObservationCaptureError('permission-denied');
    }
  } catch (error) {
    if (error instanceof ObservationCaptureError) throw error;
    // 平台不支持/调用失败时不阻断实际抓屏
  }
}

export function createElectronObservationCapture(
  deps: ElectronObservationCaptureDeps,
): () => Promise<ObservationFramePayload> {
  return () => captureObservationFrame({
    getCursorDisplay: () => cursorDisplay(deps.readGeometry())?.display ?? null,
    async grabBitmap(display) {
      assertScreenPermission();
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: display.physicalWidth, height: display.physicalHeight },
      });
      const source = sources.find((item) => item.display_id === display.displayId);
      if (!source || source.thumbnail.isEmpty()) return null;
      const size = source.thumbnail.getSize();
      if (size.width <= 0 || size.height <= 0) return null;
      const bitmap = source.thumbnail.toBitmap();
      return {
        bitmap: new Uint8Array(bitmap.buffer, bitmap.byteOffset, bitmap.byteLength),
        width: size.width,
        height: size.height,
      };
    },
    getMaskRects: deps.getMaskRects,
    encodeFrame(bitmap, width, height, plan) {
      let image = nativeImage.createFromBitmap(
        Buffer.from(bitmap.buffer, bitmap.byteOffset, bitmap.byteLength),
        { width, height },
      );
      if (plan.crop) image = image.crop(plan.crop);
      if (plan.resize) {
        image = image.resize({ width: plan.resize.width, height: plan.resize.height, quality: 'good' });
      }
      const size = image.getSize();
      return { imageBase64: image.toPNG().toString('base64'), width: size.width, height: size.height };
    },
  }, deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {});
}
