/**
 * 桌宠窗创建（M4 伴身）。
 *
 * 窗口参数经 Spike B 真机验证（transparent/frameless/alwaysOnTop/skipTaskbar，
 * setIgnoreMouseEvents forward 往返），安全三件套与主窗一致：
 * contextIsolation + sandbox + nodeIntegration:false，复用同一 preload。
 *
 * 本文件只负责「造窗 + 定位 + 加载 /pet」；穿透滞回接线、右键菜单、
 * 语音表现转发与生命周期由 pet-manager.ts 承担。
 */
import { app, BrowserWindow, screen } from 'electron';
import { isEnvFlagOn } from '@wbfm/config';
import type { BrowserWindowConstructorOptions } from 'electron';
import {
  isPointInPetHitProxy,
  normalizeAvatarModelId,
  type PetHitProxy,
} from '@wbfm/shared/pet';
import { DEV_SERVER_URL, resolvePreloadPath } from '../config';
import { attachAppOriginGuard } from '../navigation/app-origin-guard';
import type { WindowBootInfo } from '../window';
import { loadWithDevRetry } from '../wait-for-server';
import { clampIntoDisplay, type PetState } from './pet-state';

/**
 * 桌宠窗固定尺寸（DIP）：v7.22 起曾为 320×480（2:3）；真机反馈菲比走路转向时
 * 尾巴仍贴近窗口边缘被裁，继续加宽到 384×512（3:4），给尾巴/漫步摆幅与大档放大留横向余量，
 * 高度同步 +32 保持取景余量并留出拎起空间。
 */
export const PET_WINDOW_WIDTH = 384;
export const PET_WINDOW_HEIGHT = 512;

/**
 * 命中盒（DIP 坐标，与 Web 端 pet-bridge.ts PET_HIT 同一套比例）。
 * 主进程用全局光标轮询判定悬停——Windows 穿透窗 setIgnoreMouseEvents(forward)
 * 转发的 mousemove 在指针处于下层窗口时不会可靠送达渲染层，因此命中判定必须
 * 放在主进程：screen.getCursorScreenPoint（DIP）相对窗口 bounds 直接算。
 */
export const PET_HIT_DIP = {
  leftRatio: 0.15,
  rightRatio: 0.85,
  topRatio: 0.11,
} as const;

export interface CursorPoint {
  x: number;
  y: number;
}

/**
 * 全局光标是否落在桌宠命中区（坐标均为 DIP）。
 *
 * v3.0 P0：优先用渲染层上报的模型轮廓（归一化多边形）做射线命中；
 * 尚未上报/无有效轮廓时回落固定比例矩形（旧行为）。
 */
export function isCursorOverPet(
  cursor: CursorPoint,
  bounds: { x: number; y: number; width: number; height: number },
  proxy?: PetHitProxy | null,
): boolean {
  if (bounds.width <= 0 || bounds.height <= 0) return false;
  const localX = cursor.x - bounds.x;
  const localY = cursor.y - bounds.y;
  if (localX < 0 || localY < 0 || localX > bounds.width || localY > bounds.height) return false;
  if (proxy && proxy.polygons.length > 0) {
    return isPointInPetHitProxy(localX / bounds.width, localY / bounds.height, proxy);
  }
  return (
    localX >= bounds.width * PET_HIT_DIP.leftRatio &&
    localX <= bounds.width * PET_HIT_DIP.rightRatio &&
    localY >= bounds.height * PET_HIT_DIP.topRatio
  );
}

/** 纯函数：组装桌宠窗选项，便于对透明/安全开关做断言单测 */
export function buildPetWindowOptions(x: number, y: number, boot: WindowBootInfo | null)
  : BrowserWindowConstructorOptions {
  const additionalArguments: string[] = [];
  if (boot?.token) {
    additionalArguments.push(`--wbfm-token=${boot.token}`);
    additionalArguments.push(`--wbfm-base-url=${boot.url}`);
  }
  return {
    x,
    y,
    width: PET_WINDOW_WIDTH,
    height: PET_WINDOW_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    // 双击/右键需要可聚焦；显示走 showInactive 不抢当前应用焦点
    focusable: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      // v3.0 P0：帧率档位由渲染层主动控制；关掉后台节流，避免窗口被判定后台后
      // Chromium 把 rAF/定时器压到 1Hz，导致待机动作卡顿
      backgroundThrottling: false,
      additionalArguments,
    },
  };
}

/** 桌宠加载地址：/pet 独立透明路由；model 经 query 传入避免 pet 再发设置请求竞态 */
export function buildPetUrl(baseUrl: string, modelId: string | undefined): string {
  const model = normalizeAvatarModelId(modelId);
  return `${baseUrl}/pet?model=${encodeURIComponent(model)}`;
}

/**
 * 结合 screen 多显示器信息计算安全位置：
 * 记忆坐标落在某块屏内则贴边 clamp，否则回落主屏右下（拔副屏/改分辨率场景）。
 * 抽出为独立纯函数（screen 信息注入）便于单测。
 */
export function resolvePetPosition(
  state: PetState,
  workAreas: { x: number; y: number; width: number; height: number }[],
  primaryArea: { x: number; y: number; width: number; height: number } | null,
): { x: number; y: number } {
  return clampIntoDisplay(
    { x: state.x, y: state.y },
    { width: PET_WINDOW_WIDTH, height: PET_WINDOW_HEIGHT },
    workAreas,
    primaryArea,
  );
}

/** 创建桌宠窗：定位 → 置顶层级 → showInactive 显示（不抢焦）→ 加载 /pet */
export function createPetWindow(
  boot: WindowBootInfo | null,
  state: PetState,
  modelId: string | undefined,
): BrowserWindow {
  const baseUrl = boot?.url ?? DEV_SERVER_URL;
  const position = resolvePetPosition(
    state,
    screen.getAllDisplays().map((d) => d.workArea),
    screen.getPrimaryDisplay()?.workArea ?? null,
  );
  const win = new BrowserWindow(buildPetWindowOptions(position.x, position.y, boot));
  // v7.38 P0-3：桌宠窗只允许停留在应用同源
  attachAppOriginGuard(win.webContents, baseUrl);
  // ⚠️ 必须在 loadURL **之前**绑 renderer 控制台转发，否则 VrmCanvas 早期日志丢失
  win.webContents.on('console-message', (_e, level, msg) => {
    const prefix = ['VERBOSE', 'INFO', 'WARN', 'ERROR'][level] ?? 'LOG';
    process.stdout.write(`[pet-renderer:${prefix}] ${msg}\n`);
  });
  // 也捕获 window.onerror 和 unhandledrejection
  win.webContents.on('render-process-gone', (_e, details) => {
    process.stdout.write(`[pet-renderer:CRASH] reason=${details.reason} exitCode=${details.exitCode}\n`);
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    process.stdout.write(`[pet-renderer:FAIL] url=${url} code=${code} desc=${desc}\n`);
  });
  process.stdout.write(`[pet-window] created id=${win.id} modelId=${modelId}\n`);
  // 'screen-saver' 层级：高于普通置顶窗，且不触发全屏独占应用的焦点切换
  win.setAlwaysOnTop(true, 'screen-saver');
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    win.showInactive();
    // Windows 透明窗首帧偶发保留主题底色：显示后强制一次透明重绘（用户手动
    // 取消/重勾桌宠等价于重建窗口，可恢复；这里用同一窗口内的重绘兜底）
    const repaint = () => {
      if (win.isDestroyed()) return;
      win.setBackgroundColor('#00000000');
      win.webContents.invalidate();
    };
    repaint();
    setTimeout(repaint, 120);
    // dev 下默认不开 devtools（会抢焦、换模型还会堆窗）；需要时 WBFM_PET_DEVTOOLS=1 显式开启
    if (!app.isPackaged && isEnvFlagOn('petDevtools')) win.webContents.openDevTools({ mode: 'detach' });
  });
  // dev 下 dev server 可能尚未就绪/正在重启：失败后自动重载，避免停在错误页
  const petUrl = buildPetUrl(baseUrl, modelId);
  if (app.isPackaged) void win.loadURL(petUrl);
  else loadWithDevRetry(win, petUrl);
  return win;
}
