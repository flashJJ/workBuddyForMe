import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  loadURL: vi.fn(),
  isDestroyed: vi.fn(() => false),
  show: vi.fn(),
  close: vi.fn(),
  ctor: vi.fn(),
  once: vi.fn((_event: string, cb: () => void) => {
    cb();
  }),
  getPrimaryDisplay: vi.fn(),
  getAllDisplays: vi.fn(),
  saveStageState: vi.fn(),
}));

vi.mock('electron', () => ({
  BrowserWindow: vi.fn().mockImplementation((options: unknown) => {
    m.ctor(options);
    return {
      loadURL: m.loadURL,
      isDestroyed: m.isDestroyed,
      show: m.show,
      close: m.close,
      once: m.once,
      webContents: { on: vi.fn() },
      on: vi.fn(),
      getBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
      getNormalBounds: () => ({ x: 40, y: 50, width: 1200, height: 760 }),
    };
  }),
  screen: { getPrimaryDisplay: m.getPrimaryDisplay, getAllDisplays: m.getAllDisplays },
  dialog: { showSaveDialog: vi.fn() },
}));
vi.mock('./stage-state', () => ({
  loadStageState: vi.fn(() => ({ fullscreen: false, bounds: null })),
  saveStageState: m.saveStageState,
}));

import { buildStageUrl, buildStageWindowOptions, createStageWindow } from './stage-window';
import { StageManager } from './stage-manager';

const primary = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } };

beforeEach(() => {
  vi.clearAllMocks();
  m.isDestroyed.mockReturnValue(false);
  m.once.mockImplementation((_event: string, cb: () => void) => {
    cb();
  });
  m.getPrimaryDisplay.mockReturnValue(primary);
  m.getAllDisplays.mockReturnValue([primary]);
});

describe('v1.9 舞台窗选项', () => {
  it('默认全屏黑底、有最小尺寸、安全三件套与主/桌宠一致', () => {
    const opts = buildStageWindowOptions(null, true, null);
    expect(opts.fullscreen).toBe(true);
    expect(opts.frame).toBe(true);
    expect(opts.resizable).toBe(true);
    expect(opts.maximizable).toBe(true);
    expect(opts.backgroundColor).toBe('#000000');
    expect(opts.minWidth).toBeGreaterThan(0);
    expect(opts.webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    });
  });

  it('窗口化时使用持久化 bounds，不强制全屏且保留可缩放带边框', () => {
    const bounds = { x: 100, y: 80, width: 1400, height: 900 };
    const opts = buildStageWindowOptions(null, false, bounds);
    expect(opts.fullscreen).toBe(false);
    expect(opts.frame).toBe(true);
    expect(opts.resizable).toBe(true);
    expect(opts.maximizable).toBe(true);
    expect(opts).toMatchObject(bounds);
  });

  it('v7.70：历史 bounds 尺寸大于当前显示器时夹到工作区并夹回屏内', () => {
    const small = { id: 1, workArea: { x: 0, y: 0, width: 1366, height: 768 } };
    m.getPrimaryDisplay.mockReturnValue(small);
    m.getAllDisplays.mockReturnValue([small]);
    const opts = buildStageWindowOptions(null, false, {
      x: 100,
      y: 50,
      width: 1800,
      height: 1100,
    });
    expect(opts).toMatchObject({ x: 0, y: 0, width: 1366, height: 768 });
  });

  it('历史 bounds 落在已移除的扩展屏上时回落主屏居中', () => {
    const opts = buildStageWindowOptions(null, false, {
      x: 3000,
      y: 100,
      width: 1280,
      height: 800,
    });
    expect(opts.x).toBe(Math.round((1920 - 1280) / 2));
    expect(opts.y).toBe(Math.round((1040 - 800) / 2));
  });

  it('托管 boot 令牌经 additionalArguments 透传', () => {
    const opts = buildStageWindowOptions(
      { url: 'http://127.0.0.1:3100', token: 'tk-1' },
      true,
      null,
    );
    expect(opts.webPreferences?.additionalArguments).toEqual([
      '--wbfm-token=tk-1',
      '--wbfm-base-url=http://127.0.0.1:3100',
    ]);
  });

  it('createStageWindow 加载 /stage 且 ready-to-show 后显示', () => {
    const win = createStageWindow({ url: 'http://127.0.0.1:3100' }, true, null);
    expect(m.loadURL).toHaveBeenCalledWith('http://127.0.0.1:3100/stage');
    expect(m.show).toHaveBeenCalled();
    expect(win).toBeTruthy();
  });

  it('v1.9 M2/M3：runId/meetingId 直达对应舞台现场，并做 URL 编码', () => {
    expect(buildStageUrl('http://127.0.0.1:3100', { runId: 'run_1-2' })).toBe(
      'http://127.0.0.1:3100/stage?run=run_1-2',
    );
    expect(buildStageUrl('http://127.0.0.1:3100', { meetingId: 'mtg-9' })).toBe(
      'http://127.0.0.1:3100/stage?meeting=mtg-9',
    );
    // meeting 优先（互斥目标，防御）
    expect(
      buildStageUrl('http://127.0.0.1:3100', { runId: 'r', meetingId: 'm' }),
    ).toBe('http://127.0.0.1:3100/stage?meeting=m');
    expect(buildStageUrl('http://127.0.0.1:3100')).toBe('http://127.0.0.1:3100/stage');
    expect(buildStageUrl('http://127.0.0.1:3100', { theater: true })).toBe(
      'http://127.0.0.1:3100/stage?stage=play',
    );
    // free 只表达「回到裸舞台」，URL 与无目标一致
    expect(buildStageUrl('http://127.0.0.1:3100', { free: true })).toBe(
      'http://127.0.0.1:3100/stage',
    );
    createStageWindow({ url: 'http://127.0.0.1:3100' }, true, null, { runId: 'run-9' });
    expect(m.loadURL).toHaveBeenCalledWith('http://127.0.0.1:3100/stage?run=run-9');
  });

  it('v7.64 真机修复：StageManager 默认窗口化带边框打开，关闭时持久化普通 bounds 且 fullscreen=false', async () => {
    const pet = {
      isOpen: () => false,
      close: vi.fn(async () => undefined),
      open: vi.fn(async () => true),
      modelId: null,
      setStageGuard: vi.fn(),
    };
    const main = { webContents: { send: vi.fn() }, isDestroyed: () => false };
    const manager = new StageManager({
      boot: null,
      userDataDir: '/tmp/stage-window-test',
      getMainWindow: () => main as never,
      petManager: pet as never,
    });
    await manager.open();
    const opts = m.ctor.mock.calls.at(-1)?.[0] as {
      fullscreen?: boolean; frame?: boolean; resizable?: boolean; maximizable?: boolean;
    };
    expect(opts.fullscreen).toBe(false);
    expect(opts.frame).toBe(true);
    expect(opts.resizable).toBe(true);
    expect(opts.maximizable).toBe(true);
    await manager.close();
    expect(m.saveStageState).toHaveBeenLastCalledWith('/tmp/stage-window-test', {
      fullscreen: false,
      bounds: { x: 40, y: 50, width: 1200, height: 760 },
    });
  });
});
