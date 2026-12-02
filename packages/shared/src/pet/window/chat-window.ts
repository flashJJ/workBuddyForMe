/**
 * v6.4 M0：私聊独立窗 query 契约。
 *
 * `host=pet-window` 只是布局提示，不承担身份/权限；
 * 桌面端窗口身份由主进程 BrowserWindow 实例决定。
 */

export const PET_CHAT_WINDOW_HOST = 'pet-window';
export const PET_CHAT_WINDOW_HOST_PARAM = 'host';

/** 未知/空值返回 null，调用方按 v6.3 主窗紧凑模式处理；大小写敏感 */
export function parsePetChatHost(value: string | null | undefined): 'pet-window' | null {
  return value === PET_CHAT_WINDOW_HOST ? PET_CHAT_WINDOW_HOST : null;
}
