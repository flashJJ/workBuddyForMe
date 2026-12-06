/**
 * 舞台窗管理器（v1.9 M1）：
 * - 单舞台窗生命周期（幂等开关）、几何持久化；
 * - 与桌宠互斥：开舞台时关桌宠并记住，舞台关闭后按需恢复桌宠；
 * - 无 UI 截图：capturePage 抓当前帧 → 系统保存对话框写 PNG；
 * - 队列所有方在主会话：关舞台窗不退协作/会议（窗口只是显示器）。
 */
import fs from 'node:fs';
import { BrowserWindow, dialog } from 'electron';
import type { PetManager } from '../pet/pet-manager';
import { DEV_SERVER_URL } from '../config';
import type { WindowBootInfo } from '../window';
import { buildStageUrl, createStageWindow, type StageOpenTarget } from './stage-window';
import { registerStageIpc } from './stage-ipc';
import type { IpcMainLike } from '../pet/pet-ipc';
import { loadStageState, saveStageState, type StageBounds } from './stage-state';

export const STAGE_OPEN_CHANGED_CHANNEL = 'stage:open-changed';

export interface StageManagerDeps {
  boot: WindowBootInfo | null;
  userDataDir: string;
  getMainWindow: () => BrowserWindow | null;
  petManager: Pick<PetManager, 'isOpen' | 'close' | 'open' | 'modelId'>;
}

export class StageManager {
  private win: BrowserWindow | null = null;
  private quitting = false;
  /** 因开舞台而临时关掉的桌宠，舞台关闭后恢复 */
  private petWasOpen = false;
  /** 临时关闭前的桌宠模型：避免恢复时丢模型回落默认 Live2D */
  private petModelId: string | null = null;

  constructor(private readonly deps: StageManagerDeps) {}

  isOpen(): boolean {
    return Boolean(this.win && !this.win.isDestroyed());
  }

  async open(target?: StageOpenTarget): Promise<boolean> {
    if (this.win?.isDestroyed()) this.win = null;
    if (this.isOpen()) {
      // 已开窗：幂等聚焦；带目标时导航到指定现场（切换观看对象/模式）
      if (target && (target.runId || target.meetingId || target.theater || target.free)) {
        const baseUrl = this.deps.boot?.url ?? DEV_SERVER_URL;
        await this.win!.loadURL(buildStageUrl(baseUrl, target));
      }
      this.win?.focus();
      return true;
    }
    // 互斥：桌宠存活先记录并关闭（pet 自身会持久化几何）
    this.petWasOpen = this.deps.petManager.isOpen();
    if (this.petWasOpen) {
      this.petModelId = this.deps.petManager.modelId;
      await this.deps.petManager.close();
    }

    const state = loadStageState(this.deps.userDataDir);
    this.win = createStageWindow(this.deps.boot, state.fullscreen, state.bounds, target);
    this.attach(this.win);
    this.broadcast(true);
    return true;
  }

  async close(): Promise<void> {
    const win = this.win;
    if (!win || win.isDestroyed()) {
      this.handleClosed();
      return;
    }
    this.persist(win);
    win.close();
  }

  /** 舞台窗原生全屏切换（F11 走这里，避免渲染层 Fullscreen API 与原生全屏打架） */
  toggleFullscreen(): boolean {
    const win = this.win;
    if (!win || win.isDestroyed()) return false;
    const next = !win.isFullScreen();
    win.setFullScreen(next);
    return next;
  }

  /** 无 UI 截图：UI 隐藏由渲染层在调用前完成；这里抓帧 + 保存对话框 */
  async capture(): Promise<{ saved: boolean; canceled?: boolean }> {
    const win = this.win;
    if (!win || win.isDestroyed()) return { saved: false, canceled: true };
    const image = await win.webContents.capturePage();
    const result = await dialog.showSaveDialog(win, {
      title: '保存舞台截图',
      defaultPath: `wbfm-stage-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath) return { saved: false, canceled: true };
    fs.writeFileSync(result.filePath, image.toPNG());
    return { saved: true };
  }

  prepareQuit(): void {
    this.quitting = true;
    if (this.win && !this.win.isDestroyed()) {
      this.persist(this.win);
      this.win.destroy();
    }
  }

  registerIpc(ipc: IpcMainLike): void {
    registerStageIpc(
      ipc,
      {
        isOpen: () => this.isOpen(),
        open: (target?: StageOpenTarget) => this.open(target),
        close: () => this.close(),
        toggleFullscreen: () => this.toggleFullscreen(),
        capture: () => this.capture(),
      },
      {
        fromMain: (sender) => sender === this.deps.getMainWindow()?.webContents,
        fromStage: (sender) => sender === this.win?.webContents,
      },
    );
  }

  private attach(win: BrowserWindow): void {
    win.webContents.on('render-process-gone', () => {
      if (!win.isDestroyed()) win.close();
    });
    win.on('close', () => {
      if (this.win === win) this.persist(win);
    });
    win.on('closed', () => {
      // B-126：旧窗 closed 可能晚于新窗 open；只允许当前句柄清理自己，
      // 否则窗口仍显示但 isOpen=false，stage:close 的发送方校验也会失败。
      if (this.win !== win) return;
      this.handleClosed();
    });
  }

  private persist(win: BrowserWindow): void {
    if (win.isDestroyed()) return;
    const isFull = win.isFullScreen();
    let bounds: StageBounds | null = null;
    if (!isFull) {
      const b = win.getBounds();
      bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
    }
    saveStageState(this.deps.userDataDir, { fullscreen: isFull, bounds });
  }

  private handleClosed(): void {
    this.win = null;
    this.broadcast(false);
    // 互斥恢复：因舞台临时关闭的桌宠，舞台退出后原样唤回
    if (!this.quitting && this.petWasOpen) {
      this.petWasOpen = false;
      const modelId = this.petModelId ?? undefined;
      this.petModelId = null;
      void this.deps.petManager.open(modelId);
    }
  }

  private broadcast(open: boolean): void {
    const main = this.deps.getMainWindow();
    if (main && !main.isDestroyed?.()) {
      try {
        main.webContents.send(STAGE_OPEN_CHANGED_CHANNEL, open);
      } catch {
        /* 主窗销毁竞态：忽略 */
      }
    }
  }
}
