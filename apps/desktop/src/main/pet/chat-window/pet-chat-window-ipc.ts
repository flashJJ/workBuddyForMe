/**
 * v6.4 M1：私聊窗 IPC 注册与发送方校验。
 *
 * 打开通道允许主窗/桌宠窗/私聊窗（命令面板、双击、右键菜单三条入口）；
 * 关闭/最小化/回工作台只允许私聊窗自身。
 */
import {
  PET_CHAT_CLOSE_CHANNEL,
  PET_CHAT_FOCUS_MAIN_CHANNEL,
  PET_CHAT_MINIMIZE_CHANNEL,
  PET_CHAT_OPEN_CHANNEL,
  isPetChatPromptKey,
  type PetChatPromptKey,
} from '@wbfm/shared/pet';
import type { IpcMainLike } from '../pet-ipc';

export interface PetChatWindowIpcActions {
  open(promptKey?: PetChatPromptKey): Promise<boolean> | boolean;
  close(): Promise<void> | void;
  minimize(): void;
  focusMain(): void;
}

export interface PetChatWindowIpcGuards {
  fromMain(sender: unknown): boolean;
  fromPet(sender: unknown): boolean;
  fromChatWindow(sender: unknown): boolean;
}

export function registerPetChatWindowIpc(
  ipc: IpcMainLike,
  actions: PetChatWindowIpcActions,
  guards: PetChatWindowIpcGuards,
): void {
  ipc.handle(PET_CHAT_OPEN_CHANNEL, (event, raw) => {
    const allowed =
      guards.fromMain(event.sender) ||
      guards.fromPet(event.sender) ||
      guards.fromChatWindow(event.sender);
    if (!allowed) return false;
    return actions.open(isPetChatPromptKey(raw) ? raw : undefined);
  });
  ipc.handle(PET_CHAT_CLOSE_CHANNEL, (event) => {
    if (guards.fromChatWindow(event.sender)) return actions.close();
  });
  ipc.on(PET_CHAT_MINIMIZE_CHANNEL, (event) => {
    if (guards.fromChatWindow(event.sender)) actions.minimize();
  });
  ipc.on(PET_CHAT_FOCUS_MAIN_CHANNEL, (event) => {
    if (guards.fromChatWindow(event.sender)) actions.focusMain();
  });
}
