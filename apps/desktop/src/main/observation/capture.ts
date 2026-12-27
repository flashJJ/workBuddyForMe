/**
 * v7.67 M2：单帧内存采集（鼠标所在显示器整屏 + 遮罩桌宠/overlay；不落盘、不写日志）。
 * 具体 Electron 抓屏/编码由 electron-capture.ts 注入，本模块只做可单测的编排与错误映射。
 */
import { planSnapshot } from '../computer/screen-plan';
import { displayLocalPhysicalRegions, maskBitmapRegions } from './capture-mask';
import type {
  ObservationCaptureDisplay,
  ObservationFramePayload,
  ObservationRect,
} from './contracts';

export type ObservationCaptureReason = 'permission-denied' | 'capture-timeout' | 'capture-unavailable';

export class ObservationCaptureError extends Error {
  readonly reason: ObservationCaptureReason;
  constructor(reason: ObservationCaptureReason) {
    super(reason);
    this.name = 'ObservationCaptureError';
    this.reason = reason;
  }
}

export interface ObservationCapturePort {
  getCursorDisplay(): ObservationCaptureDisplay | null;
  grabBitmap(display: ObservationCaptureDisplay): Promise<{
    bitmap: Uint8Array;
    width: number;
    height: number;
  } | null>;
  /** 桌宠真实窗口/伪窗口/overlay 的全局 DIP 矩形（来自主进程实际 bounds） */
  getMaskRects(): readonly ObservationRect[];
  encodeFrame(
    bitmap: Uint8Array,
    width: number,
    height: number,
    plan: ReturnType<typeof planSnapshot>,
  ): { imageBase64: string; width: number; height: number };
}

export interface ObservationCaptureOptions {
  timeoutMs?: number;
}

const DEFAULT_CAPTURE_TIMEOUT_MS = 15_000;

/** 失败归一到稳定 reason token；不保留原始错误消息/堆栈作为审计内容 */
export function mapCaptureError(error: unknown): ObservationCaptureReason {
  if (error instanceof ObservationCaptureError) return error.reason;
  const name = error && typeof error === 'object'
    ? String((error as { name?: unknown }).name ?? '')
    : '';
  const code = error && typeof error === 'object'
    ? String((error as { code?: unknown }).code ?? '')
    : '';
  const message = error instanceof Error ? error.message : (typeof error === 'string' ? error : '');
  const text = `${name} ${code} ${message}`.toLowerCase();
  if (name === 'AbortError' || /timeout|timed out|etimedout/.test(text)) return 'capture-timeout';
  if (/permission|denied|not authorized|notallowed|access.*screen|screen.*access/.test(text)) {
    return 'permission-denied';
  }
  return 'capture-unavailable';
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ObservationCaptureError('capture-timeout')), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** 采集一帧：获取光标显示器 → 抓原始位图（内存）→ 遮罩 → 裁剪/缩放编码 → 返回帧载荷 */
export async function captureObservationFrame(
  port: ObservationCapturePort,
  options: ObservationCaptureOptions = {},
): Promise<ObservationFramePayload> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS;
  const run = async (): Promise<ObservationFramePayload> => {
    const display = port.getCursorDisplay();
    if (!display) throw new ObservationCaptureError('capture-unavailable');
    const grabbed = await port.grabBitmap(display);
    if (!grabbed || !(grabbed.bitmap instanceof Uint8Array) ||
        grabbed.width <= 0 || grabbed.height <= 0) {
      throw new ObservationCaptureError('capture-unavailable');
    }
    const { bitmap, width, height } = grabbed;
    if (bitmap.length < width * height * 4) {
      throw new ObservationCaptureError('capture-unavailable');
    }
    const regions = displayLocalPhysicalRegions(display, port.getMaskRects(), width, height);
    maskBitmapRegions(bitmap, width, height, regions);
    const plan = planSnapshot(width, height);
    const encoded = port.encodeFrame(bitmap, width, height, plan);
    if (!encoded || !encoded.imageBase64 || encoded.width <= 0 || encoded.height <= 0) {
      throw new ObservationCaptureError('capture-unavailable');
    }
    return {
      imageBase64: encoded.imageBase64,
      mimeType: 'image/png',
      width: encoded.width,
      height: encoded.height,
      sourceWidth: width,
      sourceHeight: height,
      originX: 0,
      originY: 0,
      scaleFactor: encoded.width / width,
      displayId: display.displayId,
      geometryVersion: display.geometryVersion,
    };
  };
  try {
    return await withTimeout(run(), timeoutMs);
  } catch (error) {
    throw new ObservationCaptureError(mapCaptureError(error));
  }
}
