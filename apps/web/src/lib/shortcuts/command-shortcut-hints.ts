import {
  type ShortcutActionId,
  type ShortcutBindings,
} from './shortcut-bindings';
import { formatBindingHint } from './shortcut-format';

/** 支持键盘直达的命令：在命令面板行尾显示当前实际绑定（随自定义改键实时变化） */
const COMMAND_SHORTCUT_ACTIONS: Partial<Record<string, ShortcutActionId>> = {
  'help:shortcuts': 'shortcutsOverlay',
  'help:search': 'globalSearch',
  'conv:search': 'globalSearch',
  'conv:new': 'newConversation',
  'nav:approvals': 'openApprovals',
  'nav:settings': 'openSettings',
  'set:theme': 'toggleTheme',
};

/** 解析命令的实时快捷键提示；无对应键位返回 null */
export function commandShortcutHint(
  commandId: string,
  bindings: ShortcutBindings,
  isMac: boolean,
): string | null {
  const action = COMMAND_SHORTCUT_ACTIONS[commandId];
  return action ? formatBindingHint(bindings[action], isMac) : null;
}
