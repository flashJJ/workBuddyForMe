import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyPetChatWindowDelta,
  defaultPetChatWindowBounds,
  loadPetChatWindowState,
  resolvePetChatWindowBounds,
  savePetChatWindowState,
  type PetChatWindowState,
  type PetChatWorkArea,
} from './pet-chat-window-state';

const PRIMARY: PetChatWorkArea = { x: 0, y: 0, width: 1920, height: 1040 };
const TIER: PetChatWorkArea = { x: 1920, y: 0, width: 1280, height: 1024 };

function saved(x: number, y: number, width = 420, height = 640): PetChatWindowState {
  return {
    version: 2,
    bounds: { x, y, width, height },
    pinned: false,
    muted: false,
    openOnLaunch: false,
  };
}

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-chat-state-'));
}

describe('v6.4 M1：私聊窗位置夹取', () => {
  it('无历史状态时放到主工作区右侧居中', () => {
    const bounds = resolvePetChatWindowBounds(null, [PRIMARY], null);
    expect(bounds).toEqual({ width: 420, height: 640, x: 1920 - 420 - 24, y: 200 });
  });

  it('历史坐标仍可见时保持原位置', () => {
    const bounds = resolvePetChatWindowBounds(saved(100, 120), [PRIMARY], null);
    expect(bounds).toEqual({ x: 100, y: 120, width: 420, height: 640 });
  });

  it('历史坐标越界且无桌宠锚点时回到主工作区', () => {
    const bounds = resolvePetChatWindowBounds(saved(5000, 3000), [PRIMARY], null);
    expect(bounds.x).toBe(PRIMARY.width - 420 - 24);
    expect(bounds.y).toBe(Math.round((PRIMARY.height - 640) / 2));
  });

  it('首次打开贴桌宠右侧；右越界翻到左侧', () => {
    const anchor = { x: 1000, y: 400, width: 260, height: 340 };
    const right = resolvePetChatWindowBounds(null, [PRIMARY], anchor);
    expect(right.x).toBe(1000 + 260 + 12);
    expect(right.y).toBe(400);

    const edgeAnchor = { x: 1700, y: 400, width: 260, height: 340 };
    const left = resolvePetChatWindowBounds(null, [PRIMARY], edgeAnchor);
    expect(left.x).toBe(1700 - 420 - 12);
  });

  it('跨显示器：桌宠在副屏时私聊窗留在副屏', () => {
    const anchor = { x: 2000, y: 200, width: 260, height: 340 };
    const bounds = resolvePetChatWindowBounds(null, [PRIMARY, TIER], anchor);
    expect(bounds.x).toBe(2000 + 260 + 12);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(TIER.x + TIER.width);
  });

  it('尺寸小于下限抬到 360×480，大于工作区夹到工作区', () => {
    const small = resolvePetChatWindowBounds(saved(100, 100, 200, 300), [PRIMARY], null);
    expect(small.width).toBe(360);
    expect(small.height).toBe(480);

    const huge = resolvePetChatWindowBounds(saved(0, 0, 4000, 3000), [PRIMARY], null);
    expect(huge.width).toBe(PRIMARY.width);
    expect(huge.height).toBe(PRIMARY.height);
  });

  it('重置位置口径：主工作区右侧居中、默认尺寸', () => {
    expect(defaultPetChatWindowBounds([PRIMARY])).toEqual({
      width: 420,
      height: 640,
      x: 1920 - 420 - 24,
      y: 200,
    });
  });

  it('v7.70：副屏保存的大尺寸按副屏夹取，不被主屏尺寸截断', () => {
    const smallPrimary: PetChatWorkArea = { x: 0, y: 0, width: 1366, height: 768, isPrimary: true };
    const bigSecondary: PetChatWorkArea = { x: 1366, y: 0, width: 2560, height: 1440 };
    const bounds = resolvePetChatWindowBounds(saved(1400, 200, 1500, 1000), [smallPrimary, bigSecondary], null);
    expect(bounds).toEqual({ x: 1400, y: 200, width: 1500, height: 1000 });
  });

  it('v7.70：默认位置按带主屏标记的工作区计算，不依赖 displays 顺序', () => {
    const smallPrimary: PetChatWorkArea = { x: 0, y: 0, width: 1366, height: 768, isPrimary: true };
    const bigSecondary: PetChatWorkArea = { x: 1366, y: 0, width: 2560, height: 1440 };
    expect(defaultPetChatWindowBounds([bigSecondary, smallPrimary])).toEqual({
      width: 420,
      height: 640,
      x: 1366 - 420 - 24,
      y: Math.round((768 - 640) / 2),
    });
  });
});

describe('v6.5 M2：窗口状态 v2 读写', () => {
  it('v1 文件读取时补默认值并升级 v2（丢弃 maximized）', () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'pet-chat-window.json'),
      JSON.stringify({
        version: 1,
        bounds: { x: 10, y: 20, width: 420, height: 640 },
        maximized: true,
      }),
    );
    expect(loadPetChatWindowState(dir)).toEqual({
      version: 2,
      bounds: { x: 10, y: 20, width: 420, height: 640 },
      pinned: false,
      muted: false,
      openOnLaunch: false,
    });
  });

  it('v2 写回可再读；损坏文件返回 null', () => {
    const dir = tempDir();
    const state: PetChatWindowState = {
      version: 2,
      bounds: { x: 30, y: 40, width: 400, height: 600 },
      pinned: true,
      muted: true,
      openOnLaunch: true,
    };
    savePetChatWindowState(dir, state);
    expect(loadPetChatWindowState(dir)).toEqual(state);

    fs.writeFileSync(path.join(dir, 'pet-chat-window.json'), '{oops');
    expect(loadPetChatWindowState(dir)).toBeNull();
  });

  it('缺失文件返回 null', () => {
    expect(loadPetChatWindowState(path.join(tempDir(), 'missing'))).toBeNull();
  });
});

describe('v6.4 M5：系统矩形归一化', () => {
  it('用户拖动/缩放按增量叠加，不含系统外扩', () => {
    const persisted = { x: 100, y: 200, width: 420, height: 640 };
    const from = { x: 100, y: 192, width: 426, height: 648 };
    const to = { x: 140, y: 212, width: 426, height: 648 };
    expect(applyPetChatWindowDelta(persisted, from, to)).toEqual({
      x: 140,
      y: 220,
      width: 420,
      height: 640,
    });
  });

  it('缩放只改尺寸，位置保持不变', () => {
    const persisted = { x: 100, y: 200, width: 420, height: 640 };
    const from = { x: 100, y: 192, width: 426, height: 648 };
    const to = { x: 100, y: 192, width: 466, height: 708 };
    expect(applyPetChatWindowDelta(persisted, from, to)).toEqual({
      x: 100,
      y: 200,
      width: 460,
      height: 700,
    });
  });
});
