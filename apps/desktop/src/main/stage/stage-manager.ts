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

const STAGE_OPEN_CHANGED_CHANNEL = 'stage:open-changed';

export interface StageManagerDeps {
  boot: WindowBootInfo | null;
  userDataDir: string;
  getMainWindow: () => BrowserWindow | null;
  petManager: Pick<PetManager, 'isOpen' | 'close' | 'open' | 'modelId'> & {
    /** v7.71 U6-1：登记 stage↔pet 对称互斥守卫（开桌宠先关舞台且不自动恢复） */
    setStageGuard?: (guard: { isActive(): boolean; closeForPet(): Promise<void> }) => void;
  };
  /** v7.71 U6-1：舞台窗关闭/崩溃后释放共用语音出口等跨窗资源 */
  onClosed?: () => void;
  /** v7.71 U5-2：关窗/与桌宠互斥切换时同步请求停止活跃运行与演出（非阻塞；失败不阻断） */
  stopActiveRuns?: (reason: 'stage-mutex' | 'close') => void;
}
export class StageManager {
  private win: BrowserWindow | null = null;
  /** 每次 open/close 递增，使等待桌宠或旧窗的过期请求失效 */
  private generation = 0;
  private closingWin: BrowserWindow | null = null;
  private reopenPending = false;
  private readonly openingTickets = new Set<number>();
  private closeRequested = false;
  private readonly closedWaiters = new WeakMap<BrowserWindow, Promise<void>>();
  private petRestore: Promise<unknown> | null = null;
  private quitting = false;
  /** 因开舞台而临时关掉的桌宠，舞台关闭后恢复 */
  private petWasOpen = false;
  private petModelId: string | null = null;
  /** v7.71 U6-1：本次关闭由开桌宠触发，结束后不得自动恢复桌宠 */
  private skipPetRestore = false;

  constructor(private readonly deps: StageManagerDeps) {
    deps.petManager.setStageGuard?.({
      isActive: () => this.isActive(),
      closeForPet: () => this.closeForPet(),
    });
  }

  isOpen(): boolean {
    return Boolean(this.win && !this.win.isDestroyed());
  }

  /** 窗口已开或正在关闭桌宠准备开窗：开桌宠请求据此避让 */
  isActive(): boolean {
    return this.isOpen() || this.openingTickets.size > 0;
  }

  /** 当前舞台窗 webContents（语音出口租约 sender 判定）；未开返回 null */
  getWebContents(): unknown | null {
    const win = this.win;
    return win && !win.isDestroyed() ? win.webContents : null;
  }

  /** 打开桌宠时反向关舞台：跳过桌宠自动恢复，由调用方继续开桌宠 */
  async closeForPet(): Promise<void> {
    this.notifyStopActiveRuns('stage-mutex');
    this.skipPetRestore = true;
    try {
      await this.close();
    } catch (error) {
      this.skipPetRestore = false;
      throw error;
    }
  }
  async open(target?: StageOpenTarget): Promise<boolean> {
    const ticket = ++this.generation;
    this.closeRequested = false;
    if (this.win?.isDestroyed()) this.win = null;

    // close 已请求但 closed 尚未派发：不能把 loadURL/focus 发到即将销毁的旧窗。
    if (this.win && this.closingWin === this.win) {
      this.reopenPending = true;
      await this.waitForClosed(this.win);
      if (ticket !== this.generation || this.quitting) return false;
      this.win = null;
      this.closingWin = null;
    }
    // 上一次关闭触发的桌宠恢复若仍在进行，先让它结束，再由本次 open 重新关闭。
    if (this.petRestore) {
      await this.petRestore;
      if (ticket !== this.generation || this.quitting) return false;
    }
    if (this.isOpen()) {
      const win = this.win!;
      if (target && (target.runId || target.meetingId || target.theater || target.free)) {
        const baseUrl = this.deps.boot?.url ?? DEV_SERVER_URL;
        try {
          await win.loadURL(buildStageUrl(baseUrl, target));
        } catch (error) {
          // close 可能先让 loadURL 以 ERR_FAILED 拒绝，closed/destroyed 尚未派发；
          // 只要代际已失效，这次导航就属于被取消的旧 open，不应向 IPC 抛错。
          if (ticket !== this.generation || this.quitting || this.win !== win || win.isDestroyed()) {
            return false;
          }
          throw error;
        }
      }
      if (ticket !== this.generation || this.quitting || this.win !== win || win.isDestroyed()) {
        return false;
      }
      win.focus();
      return true;
    }

    // 关窗中直接重开时 petWasOpen 必须保留，供下一次真正关闭舞台时恢复。
    if (!this.petWasOpen) {
      this.petWasOpen = this.deps.petManager.isOpen();
      if (this.petWasOpen) this.petModelId = this.deps.petManager.modelId;
    }
    this.openingTickets.add(ticket);
    try {
      if (this.petWasOpen) await this.deps.petManager.close();
    } finally {
      this.openingTickets.delete(ticket);
    }
    if (ticket !== this.generation || this.quitting) {
      // 所有并发的迟到 open 都结束后才恢复一次桌宠，避免 close 次数影响判定。
      if (this.closeRequested && this.openingTickets.size === 0 && !this.win) this.handleClosed();
      return false;
    }
    if (this.isOpen()) {
      this.win?.focus();
      return true;
    }

    const state = loadStageState(this.deps.userDataDir);
    // 真机修复：剧场/舞台改为可缩放的带边框窗口模式；保留上次普通窗口 bounds，不再默认全屏
    this.win = createStageWindow(this.deps.boot, false, state.bounds, target);
    this.attach(this.win);
    this.broadcast(true);
    return true;
  }

  async close(): Promise<void> {
    ++this.generation;
    this.closeRequested = true;
    this.reopenPending = false;
    const win = this.win;
    if (!win || win.isDestroyed()) {
      // open 仍在等待桌宠关闭：由最后一个过期 open 在 close 完成后统一恢复。
      if (this.openingTickets.size > 0) return;
      this.handleClosed();
      return;
    }
    this.persist(win);
    this.closingWin = win;
    const closed = this.waitForClosed(win);
    win.close();
    await closed;
    if (this.closingWin === win) this.closingWin = null;
  }

  toggleFullscreen(): boolean {
    const win = this.win;
    if (!win || win.isDestroyed()) return false;
    const next = !win.isFullScreen();
    win.setFullScreen(next);
    return next;
  }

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
    ++this.generation;
    this.reopenPending = false;
    if (this.win && !this.win.isDestroyed()) {
      this.persist(this.win);
      this.win.destroy();
    }
  }

  /** 只读身份判定：供验收脚本区分舞台窗与被导航到 /stage 的其他 renderer */
  isSender(sender: unknown): boolean {
    return Boolean(this.win && !this.win.isDestroyed() && sender === this.win.webContents);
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
      // 旧窗 closed 可能晚于新窗 open：只有当前句柄能清理自己。
      if (this.win !== win) return;
      this.handleClosed();
    });
  }

  private waitForClosed(win: BrowserWindow): Promise<void> {
    if (win.isDestroyed()) return Promise.resolve();
    const existing = this.closedWaiters.get(win);
    if (existing) return existing;
    const closed = new Promise<void>((resolve) => {
      win.once('closed', () => resolve());
    });
    this.closedWaiters.set(win, closed);
    return closed;
  }

  private persist(win: BrowserWindow): void {
    if (win.isDestroyed()) return;
    // 全屏时也保留还原后的普通窗口 bounds，下次以带边框窗口恢复
    const normal = typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : win.getBounds();
    const bounds: StageBounds | null = normal && normal.width > 0 && normal.height > 0
      ? { x: normal.x, y: normal.y, width: normal.width, height: normal.height }
      : null;
    saveStageState(this.deps.userDataDir, { fullscreen: false, bounds });
  }

  private handleClosed(): void {
    const skipRestore = this.skipPetRestore;
    this.skipPetRestore = false;
    const hadWindow = this.win !== null || this.closingWin !== null;
    const restorePet = this.petWasOpen && !this.reopenPending && !skipRestore;
    const modelId = this.petModelId ?? undefined;
    if (skipRestore) {
      this.petWasOpen = false;
      this.petModelId = null;
    }
    this.win = null;
    this.closingWin = null;
    this.reopenPending = false;
    if (hadWindow && !skipRestore && !this.quitting) this.notifyStopActiveRuns('close');
    this.broadcast(false);
    this.deps.onClosed?.();
    if (this.quitting || !restorePet) return;

    this.petWasOpen = false;
    this.petModelId = null;
    const restoring = Promise.resolve(this.deps.petManager.open(modelId));
    this.petRestore = restoring;
    void restoring.finally(() => {
      if (this.petRestore === restoring) this.petRestore = null;
    });
  }

  private notifyStopActiveRuns(reason: 'stage-mutex' | 'close'): void {
    try { this.deps.stopActiveRuns?.(reason); } catch { /* 停止通知失败不阻断窗口生命周期 */ }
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
