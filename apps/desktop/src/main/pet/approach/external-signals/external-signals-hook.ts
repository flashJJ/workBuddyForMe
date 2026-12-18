/**
 * v7.9 Task 6：Windows WH_MOUSE_LL 只读鼠标/滚轮钩子适配器。
 * - 仅安装 WH_MOUSE_LL（不安装键盘钩子、不调用输入写 API、不改事件）；
 * - 回调只区分 click/wheel 并立即交给命中判断，不保存坐标；始终 CallNextHookEx；
 * - 非 Windows / koffi 加载失败 / 安装失败返回 null 并只上报脱敏 code，由只读轮询降级。
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import type {
  ApproachExternalMonitorHandle,
  ApproachMouseHookEvent,
  ApproachMouseHookHandlers,
} from './types';

type NativeFn = (...args: unknown[]) => unknown;

interface KoffiModule {
  load(path: string): { func(definition: string): NativeFn };
  proto(definition: string): unknown;
  pointer(type: unknown): unknown;
  struct(name: string, def: Record<string, unknown>): unknown;
  register(callback: NativeFn, type: unknown): bigint;
  unregister(callback: bigint): void;
  decode(value: unknown, type: unknown): unknown;
}

interface Win32MouseHookBinding {
  setHook: NativeFn;
  unhook: NativeFn;
  callNext: NativeFn;
  register: (callback: NativeFn, type: unknown) => bigint;
  unregister: (callback: bigint) => void;
  decode: (ptr: unknown, type: unknown) => unknown;
  callbackPointerType: unknown;
  msllType: unknown;
}

const WH_MOUSE_LL = 14;
const WM_LBUTTONDOWN = 0x0201;
const WM_RBUTTONDOWN = 0x0204;
const WM_MBUTTONDOWN = 0x0207;
const WM_XBUTTONDOWN = 0x020b;
const WM_MOUSEWHEEL = 0x020a;
const WM_MOUSEHWHEEL = 0x020e;
const CLICK_MESSAGES: ReadonlySet<number> = new Set([
  WM_LBUTTONDOWN, WM_RBUTTONDOWN, WM_MBUTTONDOWN, WM_XBUTTONDOWN,
]);
const WHEEL_MESSAGES: ReadonlySet<number> = new Set([WM_MOUSEWHEEL, WM_MOUSEHWHEEL]);

export interface Win32MouseHookOptions {
  /** 物理像素 → DIP（生产可注入 screen.screenToDipPoint）；缺省按原值使用。 */
  toDip?: (point: { x: number; y: number }) => { x: number; y: number };
  /** 仅接收脱敏错误码，不记录原始错误/坐标/窗口内容。 */
  onError?: (code: string) => void;
}

const requireBase = typeof __filename === 'string' ? __filename : path.join(process.cwd(), 'index.js');
let bindingCache: Win32MouseHookBinding | null | undefined;

/** 生产默认物理→DIP 转换（Electron screen）；加载失败回退原值，不影响只读轮询降级。 */
function defaultToDip(point: { x: number; y: number }): { x: number; y: number } {
  try {
    const electron = createRequire(requireBase)('electron') as {
      screen?: { screenToDipPoint?: (value: { x: number; y: number }) => { x: number; y: number } };
    };
    const converted = electron.screen?.screenToDipPoint?.(point);
    if (converted && Number.isFinite(converted.x) && Number.isFinite(converted.y)) return converted;
  } catch {
    /* 非 Electron/旧版本：按原值继续 */
  }
  return point;
}

function loadBinding(): Win32MouseHookBinding | null {
  if (process.platform !== 'win32') return null;
  if (bindingCache !== undefined) return bindingCache;
  try {
    const nodeRequire = createRequire(requireBase);
    const koffi = nodeRequire('koffi') as KoffiModule;
    const user32 = koffi.load('user32.dll');
    const procType = koffi.proto('intptr_t __stdcall LowLevelMouseProc(int nCode, uintptr_t wParam, intptr_t lParam)');
    const pointType = koffi.struct('POINT', { x: 'int32_t', y: 'int32_t' });
    const msllType = koffi.struct('MSLLHOOKSTRUCT', {
      pt: pointType,
      mouseData: 'uint32_t',
      flags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    });
    bindingCache = {
      setHook: user32.func('void * __stdcall SetWindowsHookExW(int idHook, LowLevelMouseProc *lpfn, void *hmod, uint32_t dwThreadId)'),
      unhook: user32.func('bool __stdcall UnhookWindowsHookEx(void *hhk)'),
      callNext: user32.func('intptr_t __stdcall CallNextHookEx(void *hhk, int nCode, uintptr_t wParam, intptr_t lParam)'),
      register: (callback, type) => koffi.register(callback, type),
      unregister: (callback) => koffi.unregister(callback),
      decode: (ptr, type) => koffi.decode(ptr, type),
      callbackPointerType: koffi.pointer(procType),
      msllType,
    };
  } catch {
    bindingCache = null;
  }
  return bindingCache;
}

function installHook(
  binding: Win32MouseHookBinding,
  handlers: ApproachMouseHookHandlers,
  options: Win32MouseHookOptions,
): ApproachExternalMonitorHandle | null {
  let hookHandle: unknown = null;
  let registered: bigint | null = null;
  let active = true;
  const toDip = options.toDip ?? defaultToDip;
  const proc: NativeFn = (nCode, wParam, lParam) => {
    try {
      if (active && Number(nCode) >= 0) {
        const message = Number(wParam);
        const kind: ApproachMouseHookEvent['kind'] | null = CLICK_MESSAGES.has(message)
          ? 'click'
          : (WHEEL_MESSAGES.has(message) ? 'wheel' : null);
        if (kind !== null && lParam !== null && lParam !== undefined) {
          const decoded = binding.decode(lParam, binding.msllType) as
            { pt?: { x?: unknown; y?: unknown } } | null | undefined;
          const rawX = Number(decoded?.pt?.x);
          const rawY = Number(decoded?.pt?.y);
          if (Number.isFinite(rawX) && Number.isFinite(rawY)) {
            const point = toDip({ x: rawX, y: rawY });
            if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
              handlers.onEvent({ kind, x: point.x, y: point.y });
            }
          }
        }
      }
    } catch {
      options.onError?.('hook-callback-error');
    }
    // 始终放行：绝不阻断系统输入；调用失败时返回 0（低层钩子返回非 0 会吞掉事件）。
    try {
      return binding.callNext(hookHandle, Number(nCode), wParam, lParam);
    } catch {
      return 0;
    }
  };
  try {
    registered = binding.register(proc, binding.callbackPointerType);
    hookHandle = binding.setHook(WH_MOUSE_LL, registered, null, 0);
    if (!hookHandle) {
      binding.unregister(registered);
      registered = null;
      options.onError?.('hook-unavailable');
      return null;
    }
  } catch {
    if (registered !== null) {
      try { binding.unregister(registered); } catch { /* 槽位释放失败不影响降级 */ }
    }
    options.onError?.('hook-unavailable');
    return null;
  }
  return {
    stop() {
      if (!active) return;
      active = false;
      try { binding.unhook(hookHandle); } catch { /* 钩子已卸载：忽略 */ }
      if (registered !== null) {
        try { binding.unregister(registered); } catch { /* 槽位已释放：忽略 */ }
      }
      hookHandle = null;
      registered = null;
    },
  };
}

/** 惰性加载并安装只读鼠标/滚轮钩子；失败安全返回 null（调用方保留只读轮询）。 */
export function createWin32LowLevelMouseHook(
  handlers: ApproachMouseHookHandlers,
  options: Win32MouseHookOptions = {},
): ApproachExternalMonitorHandle | null {
  if (process.platform !== 'win32') return null;
  const binding = loadBinding();
  if (!binding) {
    options.onError?.('hook-nodebridge-unavailable');
    return null;
  }
  try {
    return installHook(binding, handlers, options);
  } catch {
    options.onError?.('hook-unavailable');
    return null;
  }
}
