/**
 * v7.8 Task 6：Windows 漫游暂停信号（前台全屏 / 远程会话）。
 * 仅读取 Win32 几何与系统指标，不读取窗口标题、文本或用户路径；
 * 非 Windows 或 FFI 加载失败一律返回 null（未知，交由暂停策略决定保守暂停）。
 */
import koffi from 'koffi';

type NativeFn = (...args: unknown[]) => unknown;

export interface RoamingWin32Api {
  GetForegroundWindow: NativeFn;
  GetShellWindow: NativeFn;
  GetWindowRect: NativeFn;
  MonitorFromWindow: NativeFn;
  GetMonitorInfoW: NativeFn;
  GetSystemMetrics: NativeFn;
}

export interface PixelRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const MONITOR_DEFAULTTONEAREST = 2;
const SM_REMOTESESSION = 0x1000;
const MONITORINFO_SIZE = 40;

let apiCache: RoamingWin32Api | null | undefined;

function getApi(): RoamingWin32Api | null {
  if (apiCache !== undefined) return apiCache;
  if (process.platform !== 'win32') {
    apiCache = null;
    return null;
  }
  try {
    const user32 = koffi.load('user32.dll');
    apiCache = {
      GetForegroundWindow: user32.func('void* __stdcall GetForegroundWindow()'),
      GetShellWindow: user32.func('void* __stdcall GetShellWindow()'),
      GetWindowRect: user32.func('bool __stdcall GetWindowRect(void* hwnd, _Out_ void* rect)'),
      MonitorFromWindow: user32.func('void* __stdcall MonitorFromWindow(void* hwnd, uint32_t flags)'),
      GetMonitorInfoW: user32.func('bool __stdcall GetMonitorInfoW(void* hmon, _Inout_ void* info)'),
      GetSystemMetrics: user32.func('int __stdcall GetSystemMetrics(int index)'),
    };
  } catch {
    apiCache = null;
  }
  return apiCache;
}

function readRect(buf: Buffer, offset: number): PixelRect {
  return {
    left: buf.readInt32LE(offset),
    top: buf.readInt32LE(offset + 4),
    right: buf.readInt32LE(offset + 8),
    bottom: buf.readInt32LE(offset + 12),
  };
}

function pointerKey(handle: unknown): number | null {
  if (handle === null || handle === undefined) return null;
  try {
    return Number(koffi.address(handle));
  } catch {
    return typeof handle === 'number' ? handle : null;
  }
}

/** 纯几何判定：前台窗口矩形是否覆盖整个显示器（容差 2px） */
export function isRectCoveringMonitor(
  windowRect: PixelRect,
  monitorRect: PixelRect,
  tolerance = 2,
): boolean {
  const values = [windowRect.left, windowRect.top, windowRect.right, windowRect.bottom,
    monitorRect.left, monitorRect.top, monitorRect.right, monitorRect.bottom];
  if (!values.every((v) => typeof v === 'number' && Number.isFinite(v))) return false;
  return (
    windowRect.left <= monitorRect.left + tolerance &&
    windowRect.top <= monitorRect.top + tolerance &&
    windowRect.right >= monitorRect.right - tolerance &&
    windowRect.bottom >= monitorRect.bottom - tolerance
  );
}

/**
 * 前台窗口是否全屏；桌面外壳（Progman/WorkerW）不算全屏应用。
 * 返回 null 表示检测不到（非 Windows/FFI/调用失败）。
 */
export function readForegroundFullscreen(apiOverride?: RoamingWin32Api | null): boolean | null {
  const api = apiOverride === undefined ? getApi() : apiOverride;
  if (!api) return null;
  try {
    const hwnd = api.GetForegroundWindow();
    const key = pointerKey(hwnd);
    if (key === null) return null;
    const shellKey = pointerKey(api.GetShellWindow());
    if (shellKey !== null && shellKey === key) return false;
    const winBuf = Buffer.alloc(16);
    if (!api.GetWindowRect(hwnd, winBuf)) return null;
    const windowRect = readRect(winBuf, 0);
    const monitor = api.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
    if (!monitor) return null;
    const info = Buffer.alloc(MONITORINFO_SIZE);
    info.writeUInt32LE(MONITORINFO_SIZE, 0);
    if (!api.GetMonitorInfoW(monitor, info)) return null;
    return isRectCoveringMonitor(windowRect, readRect(info, 4));
  } catch {
    return null;
  }
}

/** 是否处于远程桌面会话（SM_REMOTESESSION）；null 表示检测不到 */
export function readRemoteSession(apiOverride?: RoamingWin32Api | null): boolean | null {
  const api = apiOverride === undefined ? getApi() : apiOverride;
  if (!api) return null;
  try {
    return Number(api.GetSystemMetrics(SM_REMOTESESSION)) !== 0;
  } catch {
    return null;
  }
}
