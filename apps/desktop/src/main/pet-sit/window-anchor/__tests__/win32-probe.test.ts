import { describe, expect, it, vi } from 'vitest';
import {
  readWindowAnchorObservation,
  readWindowAnchorRect,
  type Win32AnchorProbeApi,
} from '../win32-probe';

const LWA_ALPHA = 2;
const GWL_EXSTYLE = -20;
const GWLP_USERDATA = -21;

function fakeApi(overrides: Record<string, unknown> = {}): Win32AnchorProbeApi {
  const rect = Buffer.from(new Int32Array([100, 200, 500, 400]).buffer);
  const api = {
    IsWindow: vi.fn(() => 1),
    IsWindowVisible: vi.fn(() => 1),
    IsIconic: vi.fn(() => 0),
    GetWindowLongPtrW: vi.fn((_hwnd: number, index: number) => (index === GWLP_USERDATA ? 4660 : 0)),
    GetWindowThreadProcessId: vi.fn((_hwnd: number, pidBuf: Buffer) => {
      pidBuf.writeUInt32LE(4321, 0);
      return 88;
    }),
    GetLayeredWindowAttributes: vi.fn((_hwnd: number, _key: Buffer, alpha: Buffer, flags: Buffer) => {
      alpha[0] = 240;
      flags.writeUInt32LE(LWA_ALPHA, 0);
      return 1;
    }),
    GetClassNameW: vi.fn((_hwnd: number, buf: Buffer) => {
      const name = 'Chrome_WidgetWin_1';
      buf.write(name, 0, 'utf16le');
      return name.length;
    }),
    GetWindowRect: vi.fn((_hwnd: number, buf: Buffer) => {
      rect.copy(buf);
      return 1;
    }),
    DwmGetWindowAttribute: vi.fn((_hwnd: number, attr: number, buf: Buffer, _size: number) => {
      if (attr === 9) {
        rect.copy(buf);
        return 0;
      }
      if (attr === 14) {
        buf.writeInt32LE(0, 0);
        return 0;
      }
      return 1;
    }),
    ...overrides,
  };
  return api as unknown as Win32AnchorProbeApi;
}

describe('v7.11 Task 2：按需 Win32 观测（TR-2.1 / 失败降级）', () => {
  it('读取身份/类名/创建指纹/状态/DWM 矩形并转 DIP；非 Windows/FFI 失败返回 null 不抛错', () => {
    const api = fakeApi();
    const obs = readWindowAnchorObservation(7, {
      api,
      toDip: (p) => ({ x: p.x / 2, y: p.y / 2 }),
    });
    expect(obs).toMatchObject({
      identity: {
        hwnd: 7, pid: 4321, threadId: 88, className: 'Chrome_WidgetWin_1', userData: '1234',
      },
      rectDip: { x: 50, y: 100, width: 200, height: 100 },
      visible: true, minimized: false, cloaked: false,
      toolWindow: false, noActivate: false, layered: false,
    });
    expect(JSON.stringify(obs)).not.toContain('title');
    expect(readWindowAnchorObservation(7, { api: null })).toBeNull();
    expect(readWindowAnchorObservation(0, { api })).toBeNull();
    expect(readWindowAnchorObservation(7, {
      api: fakeApi({ IsWindow: vi.fn(() => 0) }),
    })).toBeNull();
    expect(readWindowAnchorObservation(7, {
      api: fakeApi({ GetClassNameW: vi.fn(() => { throw new Error('ffi'); }) }),
    })).toBeNull();
  });

  it('DWM 扩展边框失败回落 GetWindowRect；排除标志与低透明读取', () => {
    const api = fakeApi({
      DwmGetWindowAttribute: vi.fn((_hwnd: number, attr: number) => (attr === 14 ? 1 : 1)),
      GetWindowLongPtrW: vi.fn((_hwnd: number, index: number) => {
        if (index === GWL_EXSTYLE) return 0x00000080 | 0x08000000 | 0x00080000;
        if (index === GWLP_USERDATA) return 1;
        return 0;
      }),
    });
    const obs = readWindowAnchorObservation(7, { api, toDip: (p) => p });
    expect(obs?.rectDip).toEqual({ x: 100, y: 200, width: 400, height: 200 });
    expect(obs).toMatchObject({
      toolWindow: true, noActivate: true, layered: true, layeredAlpha: 240,
    });
  });

  it('高频 readWindowAnchorRect 只读矩形，不要求类名/身份；无效句柄/异常返回 null', () => {
    const api = fakeApi({
      GetClassNameW: vi.fn(() => { throw new Error('should not be called'); }),
    });
    const rect = readWindowAnchorRect(7, { api, toDip: (p) => ({ x: p.x / 2, y: p.y / 2 }) });
    expect(rect).toEqual({ x: 50, y: 100, width: 200, height: 100 });
    expect(readWindowAnchorRect(7, { api: fakeApi({ IsWindow: vi.fn(() => 0) }), toDip: (p) => p }))
      .toBeNull();
    expect(readWindowAnchorRect(7, { api: null })).toBeNull();
  });
});
