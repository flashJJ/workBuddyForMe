import type { MessageKey } from '../i18n/index';

/**
 * 快捷键浮层（v1.2 M5，v2.4 补舞台组）唯一真源：
 * 通用/对话/侧栏/命令面板/舞台五组操作的「i18n 键 + 键位串」。
 * 浮层渲染与实际绑定必须以本表为准（快照测试防漂移）。
 * 键位串用人类可读写法（Ctrl / Shift / Enter…），非机器加速器格式。
 * UX-06：仅急停（Ctrl + Alt + Esc）为系统级全局热键；其余均为窗口内快捷键。
 */

export interface ShortcutItem {
  labelKey: MessageKey;
  /** 主键位（如 'Ctrl + K'） */
  keys: string;
  /** 可选第二键位 */
  keysAlt?: string;
}

export interface ShortcutGroup {
  titleKey: MessageKey;
  items: ShortcutItem[];
}

export const KEYBOARD_SHORTCUTS: readonly ShortcutGroup[] = [
  {
    titleKey: 'shortcuts.groups.global',
    items: [
      { labelKey: 'shortcuts.items.commandPalette', keys: 'Ctrl + K' },
      { labelKey: 'shortcuts.items.globalSearch', keys: 'Ctrl + Shift + F' },
      { labelKey: 'shortcuts.items.shortcutsOverlay', keys: 'Ctrl + /' },
      { labelKey: 'shortcuts.items.openApprovals', keys: 'Alt + Shift + A' },
      { labelKey: 'shortcuts.items.openSettings', keys: 'Alt + Shift + S' },
      { labelKey: 'shortcuts.items.toggleTheme', keys: 'Alt + Shift + T' },
      { labelKey: 'shortcuts.items.emergencyStop', keys: 'Ctrl + Alt + Esc' },
    ],
  },
  {
    titleKey: 'shortcuts.groups.chat',
    items: [
      { labelKey: 'shortcuts.items.send', keys: 'Enter' },
      { labelKey: 'shortcuts.items.newline', keys: 'Shift + Enter' },
      { labelKey: 'shortcuts.items.skipToContent', keys: 'Tab' },
      { labelKey: 'shortcuts.items.closeDialog', keys: 'Esc' },
    ],
  },
  {
    titleKey: 'shortcuts.groups.sidebar',
    items: [
      { labelKey: 'shortcuts.items.sidebarViewProjects', keys: 'Alt + 1' },
      { labelKey: 'shortcuts.items.sidebarViewRecent', keys: 'Alt + 2' },
      { labelKey: 'shortcuts.items.previousConversation', keys: 'Alt + ↑' },
      { labelKey: 'shortcuts.items.nextConversation', keys: 'Alt + ↓' },
      { labelKey: 'shortcuts.items.newConversation', keys: 'Alt + Shift + N' },
    ],
  },
  {
    titleKey: 'shortcuts.groups.commandPalette',
    items: [
      { labelKey: 'shortcuts.items.moveSelection', keys: '↑ / ↓' },
      { labelKey: 'shortcuts.items.runCommand', keys: 'Enter' },
      { labelKey: 'shortcuts.items.closePalette', keys: 'Esc' },
    ],
  },
  {
    titleKey: 'shortcuts.groups.stage',
    items: [
      { labelKey: 'shortcuts.items.toggleUi', keys: 'H' },
      { labelKey: 'shortcuts.items.fullscreen', keys: 'F11' },
      { labelKey: 'shortcuts.items.stageEsc', keys: 'Esc' },
      { labelKey: 'shortcuts.items.zoomScene', keys: 'Ctrl + 滚轮' },
    ],
  },
];
