/**
 * v6.5 M2：私聊窗驻留状态（置顶/静音/启动恢复）与 v2 落盘。
 *
 * 只处理状态与文件；窗口生命周期与几何增量仍在 manager，
 * 重置位置通过 host 回调让 manager 程序化改矩形。
 */
import {
  PET_CHAT_WINDOW_STATE_VERSION,
  type PetChatWindowState,
} from '@wbfm/shared/pet';
import {
  defaultPetChatWindowBounds,
  loadPetChatWindowState,
  savePetChatWindowState,
  type PetChatWindowBounds,
  type PetChatWorkArea,
} from './pet-chat-window-state';
import type { PetChatWindowLike } from './pet-chat-window-factory';

export interface PetChatResidencyHost {
  /** 当前私聊窗；未打开返回 null */
  window(): PetChatWindowLike | null;
  /** 当前落盘基准矩形（创建参数口径） */
  bounds(): PetChatWindowBounds | null;
  /** 程序化改矩形（重置位置） */
  applyBounds(bounds: PetChatWindowBounds): void;
  /** 工作区列表（重置位置用） */
  workAreas(): PetChatWorkArea[];
}

export class PetChatWindowResidency {
  private pinned = false;
  private muted = false;

  constructor(
    private readonly userDataDir: string,
    private readonly host: PetChatResidencyHost,
  ) {}

  /** 开窗时载入磁盘状态并同步置顶/静音；文件缺失/损坏返回 null */
  load(): PetChatWindowState | null {
    const state = loadPetChatWindowState(this.userDataDir);
    if (state) {
      this.pinned = state.pinned;
      this.muted = state.muted;
    }
    return state;
  }

  /** 当前是否置顶（开窗选项用） */
  get isPinned(): boolean {
    return this.pinned;
  }

  /** 窗口状态快照（get-state 返回；openOnLaunch 只在退出时写入） */
  getState(): PetChatWindowState {
    return {
      version: PET_CHAT_WINDOW_STATE_VERSION,
      bounds: this.host.bounds() ?? defaultPetChatWindowBounds(this.host.workAreas()),
      pinned: this.pinned,
      muted: this.muted,
      openOnLaunch: false,
    };
  }

  /** 置顶开关：floating 层级，不与桌宠 screen-saver 抢 */
  setPinned(pinned: boolean): PetChatWindowState {
    this.pinned = pinned;
    const win = this.host.window();
    if (win && !win.isDestroyed()) win.setAlwaysOnTop(pinned, 'floating');
    this.persist(false);
    return this.getState();
  }

  /** 窗口级静音只记忆到状态 v2；播报门控在 M3，不写全局设置 */
  setMuted(muted: boolean): PetChatWindowState {
    this.muted = muted;
    this.persist(false);
    return this.getState();
  }

  /** 重置到主工作区右侧居中（默认尺寸）并落盘 */
  resetPosition(): PetChatWindowState {
    this.host.applyBounds(defaultPetChatWindowBounds(this.host.workAreas()));
    this.persist(false);
    return this.getState();
  }

  /** 写窗口状态 v2；openOnLaunch 只在退出且窗口开着时为 true */
  persist(openOnLaunch: boolean): void {
    const bounds = this.host.bounds();
    if (!bounds) return;
    savePetChatWindowState(this.userDataDir, {
      version: PET_CHAT_WINDOW_STATE_VERSION,
      bounds,
      pinned: this.pinned,
      muted: this.muted,
      openOnLaunch,
    });
  }
}
