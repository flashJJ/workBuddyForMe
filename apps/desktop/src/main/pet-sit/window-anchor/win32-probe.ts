/**
 * v7.11 Task 2：按需 HWND 观测（DWM/GetWindowRect + 类名/线程/PID/创建指纹）与 Electron 显示器几何。
 * 仅 Windows；非 Windows/FFI 失败一律返回 null，不抛异常；不读取窗口标题/正文/截图。
 */
import { screen } from 'electron';
import koffi from 'koffi';
import { finite, validDipRect, type DipPoint, type DipRect, type MonitorGeometry } from '../window-anchor-types';
import type { WindowAnchorObservation } from './contracts';

type NativeFn = (...args: unknown[]) => unknown;

export interface Win32AnchorProbeApi {
  IsWindow: NativeFn;
  IsWindowVisible: NativeFn;
  IsIconic: NativeFn;
  GetWindowLongPtrW: NativeFn;
  GetWindowThreadProcessId: NativeFn;
  GetLayeredWindowAttributes: NativeFn;
  GetClassNameW: NativeFn;
  GetWindowRect: NativeFn;
  DwmGetWindowAttribute: NativeFn;
}

export interface WindowAnchorProbeOptions {
  /** 测试/隔离 spike 注入：null 模拟非 Windows 或 FFI 失败。 */
  api?: Win32AnchorProbeApi | null;
  toDip?: (point: DipPoint) => DipPoint;
}

const GWL_EXSTYLE = -20;
const GWLP_USERDATA = -21;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_NOACTIVATE = 0x08000000;
const WS_EX_LAYERED = 0x00080000;
const LWA_ALPHA = 0x2;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DWMWA_CLOAKED = 14;
const CLASS_BUF_CHARS = 256;

let apiCache: Win32AnchorProbeApi | null | undefined;

function getApi(): Win32AnchorProbeApi | null {
  if (apiCache !== undefined) return apiCache;
  if (process.platform !== 'win32') {
    apiCache = null;
    return null;
  }
  try {
    const user32 = koffi.load('user32.dll');
    const dwmapi = koffi.load('dwmapi.dll');
    apiCache = {
      IsWindow: user32.func('bool __stdcall IsWindow(intptr_t hwnd)'),
      IsWindowVisible: user32.func('bool __stdcall IsWindowVisible(intptr_t hwnd)'),
      IsIconic: user32.func('bool __stdcall IsIconic(intptr_t hwnd)'),
      GetWindowLongPtrW: user32.func('intptr_t __stdcall GetWindowLongPtrW(intptr_t hwnd, int index)'),
      GetWindowThreadProcessId: user32.func(
        'uint32 __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ void *pid)',
      ),
      GetLayeredWindowAttributes: user32.func(
        'bool __stdcall GetLayeredWindowAttributes(intptr_t hwnd, _Out_ void *key, _Out_ void *alpha, _Out_ void *flags)',
      ),
      GetClassNameW: user32.func(
        'int __stdcall GetClassNameW(intptr_t hwnd, _Out_ void *buf, int maxCount)',
      ),
      GetWindowRect: user32.func('bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ void *rect)'),
      DwmGetWindowAttribute: dwmapi.func(
        'long __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32_t attr, _Out_ void *value, uint32_t size)',
      ),
    };
  } catch {
    apiCache = null;
  }
  return apiCache;
}

function defaultApi(options: WindowAnchorProbeOptions): Win32AnchorProbeApi | null {
  return 'api' in options ? options.api ?? null : getApi();
}

function defaultToDip(options: WindowAnchorProbeOptions): (point: DipPoint) => DipPoint {
  return options.toDip ?? ((point) => screen.screenToDipPoint(point));
}

function readPhysicalRect(api: Win32AnchorProbeApi, hwnd: number, buf: Buffer): boolean {
  if (Number(api.DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, buf, 16)) === 0) {
    return true;
  }
  return Boolean(api.GetWindowRect(hwnd, buf));
}

function readPhysicalRectDip(
  api: Win32AnchorProbeApi,
  hwnd: number,
  toDip: (point: DipPoint) => DipPoint,
): DipRect | null {
  const buf = Buffer.alloc(16);
  if (!readPhysicalRect(api, hwnd, buf)) return null;
  const left = buf.readInt32LE(0);
  const top = buf.readInt32LE(4);
  const right = buf.readInt32LE(8);
  const bottom = buf.readInt32LE(12);
  if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) {
    return null;
  }
  const tl = toDip({ x: left, y: top });
  const br = toDip({ x: right, y: bottom });
  const rect = {
    x: Math.min(tl.x, br.x),
    y: Math.min(tl.y, br.y),
    width: Math.abs(br.x - tl.x),
    height: Math.abs(br.y - tl.y),
  };
  return validDipRect(rect) ? rect : null;
}

function isCloaked(api: Win32AnchorProbeApi, hwnd: number): boolean {
  const buf = Buffer.alloc(4);
  if (Number(api.DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, buf, 4)) !== 0) return false;
  return buf.readInt32LE(0) !== 0;
}

function layeredAlpha(api: Win32AnchorProbeApi, hwnd: number, exStyle: number): number | undefined {
  if ((exStyle & WS_EX_LAYERED) === 0) return undefined;
  const key = Buffer.alloc(4);
  const alpha = Buffer.alloc(1);
  const flags = Buffer.alloc(4);
  if (!api.GetLayeredWindowAttributes(hwnd, key, alpha, flags)) return undefined;
  return (flags.readUInt32LE(0) & LWA_ALPHA) !== 0 ? alpha[0] : undefined;
}

function readClassName(api: Win32AnchorProbeApi, hwnd: number): string | null {
  const buf = Buffer.alloc(CLASS_BUF_CHARS * 2);
  const len = Number(api.GetClassNameW(hwnd, buf, CLASS_BUF_CHARS));
  if (!Number.isFinite(len) || len <= 0) return null;
  const name = buf.toString('utf16le', 0, Math.max(0, len) * 2).split('\0')[0] ?? '';
  return name.length > 0 ? name : null;
}

function readUserDataHex(api: Win32AnchorProbeApi, hwnd: number): string {
  try {
    const raw = api.GetWindowLongPtrW(hwnd, GWLP_USERDATA);
    if (typeof raw === 'bigint') return raw.toString(16);
    if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw).toString(16);
    return String(raw ?? 0);
  } catch {
    return '0';
  }
}

/** 高频按需矩形读取：仅 DWM 扩展边框/GetWindowRect + DIP 转换，不做身份复核与窗口枚举。 */
export function readWindowAnchorRect(
  hwnd: number,
  options: WindowAnchorProbeOptions = {},
): DipRect | null {
  if (!finite(hwnd) || hwnd <= 0) return null;
  const api = defaultApi(options);
  if (!api) return null;
  try {
    if (!Number(api.IsWindow(hwnd))) return null;
    return readPhysicalRectDip(api, hwnd, defaultToDip(options));
  } catch {
    return null;
  }
}

/** 低频完整观测：可见/最小化/cloaked/工具窗/NOACTIVATE/透明/类名/线程/PID/USERDATA + 当前矩形。 */
export function readWindowAnchorObservation(
  hwnd: number,
  options: WindowAnchorProbeOptions = {},
): WindowAnchorObservation | null {
  if (!finite(hwnd) || hwnd <= 0) return null;
  const api = defaultApi(options);
  if (!api) return null;
  try {
    if (!Number(api.IsWindow(hwnd))) return null;
    const pidBuf = Buffer.alloc(4);
    const threadId = Number(api.GetWindowThreadProcessId(hwnd, pidBuf));
    const pid = pidBuf.readUInt32LE(0);
    if (!Number.isFinite(threadId) || threadId <= 0 || pid <= 0) return null;
    const className = readClassName(api, hwnd);
    if (!className) return null;
    const rectDip = readPhysicalRectDip(api, hwnd, defaultToDip(options));
    if (!rectDip) return null;
    const exStyle = Number(api.GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
    const alpha = layeredAlpha(api, hwnd, exStyle);
    return {
      identity: {
        hwnd,
        pid,
        threadId,
        className,
        userData: readUserDataHex(api, hwnd),
      },
      rectDip,
      visible: Boolean(api.IsWindowVisible(hwnd)),
      minimized: Boolean(api.IsIconic(hwnd)),
      cloaked: isCloaked(api, hwnd),
      toolWindow: (exStyle & WS_EX_TOOLWINDOW) !== 0,
      noActivate: (exStyle & WS_EX_NOACTIVATE) !== 0,
      layered: (exStyle & WS_EX_LAYERED) !== 0,
      ...(alpha !== undefined ? { layeredAlpha: alpha } : {}),
    };
  } catch {
    return null;
  }
}

/** Electron DIP 显示器几何（复用 per-monitor-v2 的 DIP 工作区；仅提供落点/坐标版本所需字段）。 */
export function resolveScreenAnchorMonitor(rectDip: DipRect): MonitorGeometry | null {
  if (!validDipRect(rectDip)) return null;
  try {
    const display = screen.getDisplayMatching(rectDip);
    if (!display || !display.bounds || !validDipRect(display.workArea)) return null;
    const scaleFactor = display.scaleFactor > 0 ? display.scaleFactor : 1;
    return {
      displayId: String(display.id),
      physicalOrigin: { x: 0, y: 0 },
      dipOrigin: { x: display.bounds.x, y: display.bounds.y },
      scaleFactor,
      workAreaDip: {
        x: display.workArea.x,
        y: display.workArea.y,
        width: display.workArea.width,
        height: display.workArea.height,
      },
      geometryVersion: 1,
    };
  } catch {
    return null;
  }
}
