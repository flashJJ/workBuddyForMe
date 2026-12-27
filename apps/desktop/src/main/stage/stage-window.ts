/**
 * 舞台窗创建（v1.9 M1）。
 * 与桌宠/主窗同一安全三件套（contextIsolation + sandbox + nodeIntegration:false，
 * 复用同一 preload 注入托管令牌）；全屏 BrowserWindow 加载 /stage 独立路由。
 */
import { BrowserWindow, screen } from 'electron';
import type { BrowserWindowConstructorOptions } from 'electron';
import { DEV_SERVER_URL, resolvePreloadPath } from '../config';
import { attachAppOriginGuard } from '../navigation/app-origin-guard';
import { ensureVisibleWindowState } from '../window-state';
import type { WindowBootInfo } from '../window';
import type { StageBounds } from './stage-state';

/** 窗口化最小/默认尺寸（DIP） */
const STAGE_DEFAULT_WIDTH = 1280;
const STAGE_DEFAULT_HEIGHT = 800;

/** 纯函数：组装舞台窗选项 */
export function buildStageWindowOptions(
  boot: WindowBootInfo | null,
  fullscreen: boolean,
  bounds: StageBounds | null,
): BrowserWindowConstructorOptions {
  const primary = screen.getPrimaryDisplay();
  const workArea = primary.workArea;
  // 扩展屏移除后历史 bounds 可能完全离屏：丢弃坐标后回落主屏居中
  const visible = bounds
    ? ensureVisibleWindowState(
        bounds,
        screen.getAllDisplays().map((display) => display.workArea),
      )
    : null;
  const usable = visible && visible.x !== undefined && visible.y !== undefined ? visible : null;
  const width = usable?.width ?? Math.min(STAGE_DEFAULT_WIDTH, workArea.width);
  const height = usable?.height ?? Math.min(STAGE_DEFAULT_HEIGHT, workArea.height);
  const x = usable?.x ?? Math.round(workArea.x + (workArea.width - width) / 2);
  const y = usable?.y ?? Math.round(workArea.y + (workArea.height - height) / 2);

  const additionalArguments: string[] = [];
  if (boot?.token) {
    additionalArguments.push(`--wbfm-token=${boot.token}`);
    additionalArguments.push(`--wbfm-base-url=${boot.url}`);
  }

  return {
    x,
    y,
    width,
    height,
    minWidth: 960,
    minHeight: 640,
    // 真机修复：剧场/舞台以可缩放的带边框窗口打开（可用 F11 临时全屏）
    frame: true,
    resizable: true,
    maximizable: true,
    show: false,
    fullscreen,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    title: 'WorkBuddyForMe Stage',
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      additionalArguments,
    },
  };
}

/** 舞台路由目标：会议 > 协作 > 小剧场 > 自由舞台 */
export interface StageOpenTarget {
  runId?: string;
  meetingId?: string;
  /** v3.1：直达小剧场（/stage?stage=play） */
  theater?: boolean;
  /** v3.1：显式自由舞台；已开窗时也导航回裸 /stage */
  free?: boolean;
}

/** 舞台路由：会议/协作/小剧场直达对应现场，其余回落自由舞台 */
export function buildStageUrl(
  baseUrl: string,
  target?: StageOpenTarget,
): string {
  const root = `${baseUrl}/stage`;
  if (target?.meetingId) return `${root}?meeting=${encodeURIComponent(target.meetingId)}`;
  if (target?.runId) return `${root}?run=${encodeURIComponent(target.runId)}`;
  if (target?.theater) return `${root}?stage=play`;
  return root;
}

/** 创建舞台窗并加载 /stage（可带 run/meeting/theater 直达现场） */
export function createStageWindow(
  boot: WindowBootInfo | null,
  fullscreen: boolean,
  bounds: StageBounds | null,
  target?: StageOpenTarget,
): BrowserWindow {
  const baseUrl = boot?.url ?? DEV_SERVER_URL;
  const win = new BrowserWindow(buildStageWindowOptions(boot, fullscreen, bounds));
  // v7.38 P0-3：舞台窗只允许停留在应用同源
  attachAppOriginGuard(win.webContents, baseUrl);
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
  });
  void win.loadURL(buildStageUrl(baseUrl, target));
  return win;
}
