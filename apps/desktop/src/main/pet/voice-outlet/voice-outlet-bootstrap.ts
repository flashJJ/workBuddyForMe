/**
 * v6.4 M2：语音出口仲裁接线（broker + voice:* IPC）。
 *
 * 角色只按窗口实例判定：主窗 → main，私聊窗 → pet-chat；
 * 未注册窗口的 claim 拒绝。
 */
import { ipcMain, type BrowserWindow } from 'electron';
import { VOICE_OWNER_CHANNEL, type VoiceOwnerEvent, type VoiceWindowRole } from '@wbfm/shared/pet';
import type { IpcMainLike } from '../pet-ipc';
import type { PetChatWindowManager } from '../chat-window/pet-chat-window-manager';
import { VoiceOutletBroker } from './voice-outlet-broker';
import { registerVoiceOutletIpc } from './voice-outlet-ipc';

interface SenderLike {
  send(channel: string, payload: unknown): void;
}

export interface AppVoiceOutletDeps {
  getMainWindow: () => BrowserWindow | null;
  getChatWindow: () => PetChatWindowManager | null;
  /** v7.71 U6-1：舞台窗 webContents（与 main / pet-chat 共用唯一语音出口租约） */
  getStageWebContents?: () => unknown | null;
  onOwnerChanged?: (ownerId: VoiceWindowRole, previous: VoiceWindowRole) => void;
  ipc?: IpcMainLike;
}

function senderOf(role: VoiceWindowRole, deps: AppVoiceOutletDeps): SenderLike | null {
  if (role === 'main') {
    const win = deps.getMainWindow();
    return win && !win.isDestroyed() ? (win.webContents as unknown as SenderLike) : null;
  }
  if (role === 'stage') return (deps.getStageWebContents?.() as SenderLike | null) ?? null;
  return (deps.getChatWindow()?.getWebContents() as SenderLike | null) ?? null;
}

export function createAppVoiceOutletBroker(deps: AppVoiceOutletDeps): VoiceOutletBroker {
  const broker = new VoiceOutletBroker({
    send: (role, event: VoiceOwnerEvent) => {
      try {
        senderOf(role, deps)?.send(VOICE_OWNER_CHANNEL, event);
      } catch {
        /* 窗口销毁竞态：忽略 */
      }
    },
    getSender: (role) => senderOf(role, deps),
    ...(deps.onOwnerChanged ? { onOwnerChanged: deps.onOwnerChanged } : {}),
  });
  registerVoiceOutletIpc(deps.ipc ?? ipcMain, {
    broker,
    resolveRole: (sender) => {
      if (sender === null || sender === undefined) return null;
      if (sender === senderOf('main', deps)) return 'main';
      if (sender === senderOf('pet-chat', deps)) return 'pet-chat';
      if (sender === senderOf('stage', deps)) return 'stage';
      return null;
    },
  });
  return broker;
}
