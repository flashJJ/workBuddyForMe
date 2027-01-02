import type { MessageKey } from '@wbfm/shared/i18n';
import type { ShortcutActionId } from '@/lib/shortcuts/shortcut-bindings';

/** 可自定义动作 → i18n 标签键（与 shared KEYBOARD_SHORTCUTS 的 labelKey 对应） */
export const ACTION_LABEL_KEYS: Record<ShortcutActionId, MessageKey> = {
  commandPalette: 'shortcuts.items.commandPalette',
  globalSearch: 'shortcuts.items.globalSearch',
  shortcutsOverlay: 'shortcuts.items.shortcutsOverlay',
  openApprovals: 'shortcuts.items.openApprovals',
  openSettings: 'shortcuts.items.openSettings',
  toggleTheme: 'shortcuts.items.toggleTheme',
  sidebarViewProjects: 'shortcuts.items.sidebarViewProjects',
  sidebarViewRecent: 'shortcuts.items.sidebarViewRecent',
  previousConversation: 'shortcuts.items.previousConversation',
  nextConversation: 'shortcuts.items.nextConversation',
  newConversation: 'shortcuts.items.newConversation',
};

/** shared 标签键 → 可自定义动作（对话/舞台等固定快捷键不在此表） */
export const ACTION_BY_LABEL_KEY: Partial<Record<MessageKey, ShortcutActionId>> = {
  'shortcuts.items.commandPalette': 'commandPalette',
  'shortcuts.items.globalSearch': 'globalSearch',
  'shortcuts.items.shortcutsOverlay': 'shortcutsOverlay',
  'shortcuts.items.openApprovals': 'openApprovals',
  'shortcuts.items.openSettings': 'openSettings',
  'shortcuts.items.toggleTheme': 'toggleTheme',
  'shortcuts.items.sidebarViewProjects': 'sidebarViewProjects',
  'shortcuts.items.sidebarViewRecent': 'sidebarViewRecent',
  'shortcuts.items.previousConversation': 'previousConversation',
  'shortcuts.items.nextConversation': 'nextConversation',
  'shortcuts.items.newConversation': 'newConversation',
};
