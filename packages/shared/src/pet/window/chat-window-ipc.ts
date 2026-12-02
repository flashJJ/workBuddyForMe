/**
 * v6.4 M1：私聊独立窗 IPC 契约。
 *
 * 只冻结通道名与桥类型；窗口身份由主进程 BrowserWindow 实例决定，
 * 渲染层拿不到也无法伪造。preload 因 sandbox 限制内联同一批字面量。
 */
import type { PetChatPromptKey } from '../../schemas/pet';

/** 打开/复用私聊窗（主窗、桌宠窗、私聊窗均可调用） */
export const PET_CHAT_OPEN_CHANNEL = 'pet-chat:open';
/** 关闭私聊窗（仅私聊窗自身） */
export const PET_CHAT_CLOSE_CHANNEL = 'pet-chat:close';
/** 最小化私聊窗（仅私聊窗自身） */
export const PET_CHAT_MINIMIZE_CHANNEL = 'pet-chat:minimize';
/** 聚焦主窗，不关闭私聊窗（仅私聊窗自身） */
export const PET_CHAT_FOCUS_MAIN_CHANNEL = 'pet-chat:focus-main';

/** preload 暴露的 window.wbfm.petChatWindow */
export interface WbfmPetChatWindowBridge {
  /** 打开或聚焦私聊窗；promptKey 只预填草稿，不自动发送 */
  open(promptKey?: PetChatPromptKey): Promise<boolean>;
  /** 关闭私聊窗（不退出应用、不关闭桌宠） */
  close(): Promise<void>;
  minimize(): void;
  /** 回到工作台：聚焦主窗，私聊窗保留 */
  focusMain(): void;
}
