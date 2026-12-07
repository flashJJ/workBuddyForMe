/**
 * v6.4 M1：私聊窗 IPC 注册与发送方校验。
 *
 * 打开通道允许主窗/桌宠窗/私聊窗（命令面板、双击、右键菜单三条入口）；
 * 关闭/最小化/回工作台/窗口状态只允许私聊窗自身（v6.5 M2 增加状态四通道）。
 */
import {
  PET_CHAT_CLOSE_CHANNEL,
  PET_CHAT_FOCUS_MAIN_CHANNEL,
  PET_CHAT_GET_STATE_CHANNEL,
  PET_CHAT_MINIMIZE_CHANNEL,
  PET_CHAT_OPEN_CHANNEL,
  PET_CHAT_RESET_POSITION_CHANNEL,
  PET_CHAT_SET_MUTED_CHANNEL,
  PET_CHAT_SET_PINNED_CHANNEL,
  isPetChatPromptKey,
  sanitizeAppPath,
  petChatSetMutedRequestSchema,
  petChatSetPinnedRequestSchema,
  type PetChatPromptKey,
  type PetChatWindowState,
} from '@wbfm/shared/pet';
import type { IpcMainLike } from '../pet-ipc';

export interface PetChatWindowIpcActions {
  open(promptKey?: PetChatPromptKey): Promise<boolean> | boolean;
  close(): Promise<void> | void;
  minimize(): void;
  focusMain(path?: string): void;
  /** v6.5 M2：窗口状态快照 */
  getState(): PetChatWindowState;
  /** v6.5 M2：置顶开关 */
  setPinned(pinned: boolean): PetChatWindowState;
  /** v6.5 M2：窗口级静音（M2 只记忆） */
  setMuted(muted: boolean): PetChatWindowState;
  /** v6.5 M2：重置到主工作区右侧 */
  resetPosition(): PetChatWindowState;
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
  ipc.on(PET_CHAT_FOCUS_MAIN_CHANNEL, (event, rawPath) => {
    if (guards.fromChatWindow(event.sender)) actions.focusMain(sanitizeAppPath(rawPath));
  });
  // v6.5 M2：状态四通道都只接受当前私聊窗；非法来源/载荷返回 null
  ipc.handle(PET_CHAT_GET_STATE_CHANNEL, (event) =>
    guards.fromChatWindow(event.sender) ? actions.getState() : null,
  );
  ipc.handle(PET_CHAT_SET_PINNED_CHANNEL, (event, raw) => {
    if (!guards.fromChatWindow(event.sender)) return null;
    const parsed = petChatSetPinnedRequestSchema.safeParse(raw);
    return parsed.success ? actions.setPinned(parsed.data.pinned) : null;
  });
  ipc.handle(PET_CHAT_SET_MUTED_CHANNEL, (event, raw) => {
    if (!guards.fromChatWindow(event.sender)) return null;
    const parsed = petChatSetMutedRequestSchema.safeParse(raw);
    return parsed.success ? actions.setMuted(parsed.data.muted) : null;
  });
  ipc.handle(PET_CHAT_RESET_POSITION_CHANNEL, (event) =>
    guards.fromChatWindow(event.sender) ? actions.resetPosition() : null,
  );
}
