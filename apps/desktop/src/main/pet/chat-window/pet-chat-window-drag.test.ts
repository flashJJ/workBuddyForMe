import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindowConstructorOptions } from 'electron';

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }] },
  shell: { openExternal: vi.fn() },
}));

import { PetChatWindowManager } from './pet-chat-window-manager';
import type { PetChatWindowLike } from './pet-chat-window-factory';
import type { PetChatWindowBounds } from './pet-chat-window-state';
import { resolveSnappedPetChatBounds } from './pet-chat-window-snap';

const PRIMARY = { x: 0, y: 0, width: 1920, height: 1040 };
const TIER = { x: 1920, y: 0, width: 1280, height: 1024 };
const SIZE = { width: 420, height: 640 };

describe('v6.5 M2：私聊窗拖动贴边', () => {
  it('靠近右边缘（≤12）吸附到 8px margin', () => {
    const snapped = resolveSnappedPetChatBounds(
      { x: 1920 - 420 - 6, y: 300, ...SIZE },
      [PRIMARY],
    );
    expect(snapped).toEqual({ x: 1920 - 420 - 8, y: 300, ...SIZE });
  });

  it('靠近左/上/下边缘分别吸附，另一轴保持原位', () => {
    expect(resolveSnappedPetChatBounds({ x: 5, y: 300, ...SIZE }, [PRIMARY]).x).toBe(8);
    expect(resolveSnappedPetChatBounds({ x: 500, y: 3, ...SIZE }, [PRIMARY]).y).toBe(8);
    expect(resolveSnappedPetChatBounds({ x: 500, y: 1040 - 640 - 4, ...SIZE }, [PRIMARY]).y).toBe(
      1040 - 640 - 8,
    );
  });

  it('不在阈值内（中间区域）原样返回', () => {
    const bounds = { x: 700, y: 300, ...SIZE };
    expect(resolveSnappedPetChatBounds(bounds, [PRIMARY])).toBe(bounds);
  });

  it('以窗口中心点所属工作区为准（副屏贴副屏边）', () => {
    const snapped = resolveSnappedPetChatBounds(
      { x: 1920 + 1280 - 420 - 5, y: 200, ...SIZE },
      [PRIMARY, TIER],
    );
    expect(snapped.x).toBe(1920 + 1280 - 420 - 8);
  });

  it('无工作区时原样返回（防御空数组）', () => {
    const bounds = { x: 0, y: 0, ...SIZE };
    expect(resolveSnappedPetChatBounds(bounds, [])).toBe(bounds);
  });
});

describe('v6.4 M5：落盘归一化系统外扩', () => {
  it('开关循环尺寸不漂移（系统外扩不写回）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-chat-drag-'));
    const inset = { dx: 0, dy: -8, dw: 6, dh: 8 };
    const factory = vi.fn((options: BrowserWindowConstructorOptions, _url: string) => {
      const requested: PetChatWindowBounds = {
        x: Number(options.x ?? 0),
        y: Number(options.y ?? 0),
        width: Number(options.width ?? 0),
        height: Number(options.height ?? 0),
      };
      return createInsetWindow(requested, inset);
    });
    const manager = new PetChatWindowManager({
      userDataDir: dir,
      boot: { url: 'http://127.0.0.1:42337', token: 't' },
      isDev: false,
      getMainWindow: () => null,
      getWorkAreas: () => [PRIMARY],
      createWindow: factory,
    });
    await manager.open();
    manager.close();
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'pet-chat-window.json'), 'utf8'));
    expect(saved.bounds).toEqual({ x: 1476, y: 200, width: 420, height: 640 });
  });
});

/** 测量矩形比创建参数外扩几像素的假窗口（模拟 Windows 高 DPI） */
function createInsetWindow(
  requested: PetChatWindowBounds,
  inset: { dx: number; dy: number; dw: number; dh: number },
): PetChatWindowLike {
  const noop = vi.fn();
  return {
    webContents: { send: noop, setWindowOpenHandler: noop, on: noop },
    isDestroyed: () => false,
    isMinimized: () => false,
    restore: noop,
    show: noop,
    focus: noop,
    minimize: noop,
    close: noop,
    destroy: noop,
    getBounds: () => ({
      x: requested.x + inset.dx,
      y: requested.y + inset.dy,
      width: requested.width + inset.dw,
      height: requested.height + inset.dh,
    }),
    setBounds: noop,
    setAlwaysOnTop: noop,
    once: noop,
    on: noop,
  } as unknown as PetChatWindowLike;
}
