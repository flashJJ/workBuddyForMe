/**
 * v6.4 M1：私聊独立窗 IPC 契约。
 *
 * 只冻结通道名与桥类型；窗口身份由主进程 BrowserWindow 实例决定，
 * 渲染层拿不到也无法伪造。preload 因 sandbox 限制内联同一批字面量。
 */
import { z } from 'zod';
import type { PetChatPromptKey } from '../../schemas/pet';
import type { PetChatWindowState } from './state/chat-window-state';

/** 打开/复用私聊窗（主窗、桌宠窗、私聊窗均可调用） */
export const PET_CHAT_OPEN_CHANNEL = 'pet-chat:open';
/** 关闭私聊窗（仅私聊窗自身） */
export const PET_CHAT_CLOSE_CHANNEL = 'pet-chat:close';
/** 最小化私聊窗（仅私聊窗自身） */
export const PET_CHAT_MINIMIZE_CHANNEL = 'pet-chat:minimize';
/** 聚焦主窗，不关闭私聊窗（仅私聊窗自身）；可选站内路径交给主窗路由 */
export const PET_CHAT_FOCUS_MAIN_CHANNEL = 'pet-chat:focus-main';

/** 只允许本站绝对路径，阻止 //host、\\host 或外部 URL 经深链打开。 */
export function sanitizeAppPath(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) {
    return undefined;
  }
  return raw;
}

/** v6.5：读取窗口状态（仅私聊窗自身） */
export const PET_CHAT_GET_STATE_CHANNEL = 'pet-chat:get-state';
/** v6.5：置顶开关（仅私聊窗自身） */
export const PET_CHAT_SET_PINNED_CHANNEL = 'pet-chat:set-pinned';
/** v6.5：窗口级静音（仅私聊窗自身） */
export const PET_CHAT_SET_MUTED_CHANNEL = 'pet-chat:set-muted';
/** v6.5：重置位置到主工作区右侧（仅私聊窗自身） */
export const PET_CHAT_RESET_POSITION_CHANNEL = 'pet-chat:reset-position';

/** v6.5：置顶载荷；未知字段拒绝 */
export const petChatSetPinnedRequestSchema = z.object({ pinned: z.boolean() }).strict();
export type PetChatSetPinnedRequest = z.infer<typeof petChatSetPinnedRequestSchema>;

/** v6.5：静音载荷；未知字段拒绝 */
export const petChatSetMutedRequestSchema = z.object({ muted: z.boolean() }).strict();
export type PetChatSetMutedRequest = z.infer<typeof petChatSetMutedRequestSchema>;

/** preload 暴露的 window.wbfm.petChatWindow */
export interface WbfmPetChatWindowBridge {
  /** 打开或聚焦私聊窗；promptKey 只预填草稿，不自动发送 */
  open(promptKey?: PetChatPromptKey): Promise<boolean>;
  /** 关闭私聊窗（不退出应用、不关闭桌宠） */
  close(): Promise<void>;
  minimize(): void;
  /** 回到工作台：聚焦主窗，私聊窗保留；传入站内路径时由主窗导航 */
  focusMain(path?: string): void;
  /** v6.5：窗口状态快照（旧桌面端可能缺失） */
  /** 仅当前私聊窗返回状态；主窗/桌宠窗调用返回 null */
  getState?(): Promise<PetChatWindowState | null>;
  /** v6.5：置顶开关；返回写入后的状态 */
  setPinned?(pinned: boolean): Promise<PetChatWindowState>;
  /** v6.5：窗口级静音；返回写入后的状态 */
  setMuted?(muted: boolean): Promise<PetChatWindowState>;
  /** v6.5：重置到主工作区右侧；返回新状态 */
  resetPosition?(): Promise<PetChatWindowState>;
}
