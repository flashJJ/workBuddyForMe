import type { ShortcutBinding } from './shortcut-bindings';

const displayKey = (key: string) => {
  if (key === 'arrowup') return '↑';
  if (key === 'arrowdown') return '↓';
  return key === '/' ? '/' : key.toUpperCase();
};

/** 浮层展示格式：`Ctrl + Shift + F` / `Alt + Shift + N`（默认值与 shared KEYBOARD_SHORTCUTS 文案完全一致） */
export function formatBindingKeys(binding: ShortcutBinding): string {
  const modifier = binding.mod === 'alt' ? 'Alt' : 'Ctrl';
  return `${modifier} + ${binding.shift ? 'Shift + ' : ''}${displayKey(binding.key)}`;
}

/** 提示文案格式：非 mac `Ctrl+K` / `Alt+Shift+N`；mac `⌘K` / `⌥⇧N` */
export function formatBindingHint(binding: ShortcutBinding, isMac: boolean): string {
  const key = displayKey(binding.key);
  if (binding.mod === 'alt') {
    return isMac ? `⌥${binding.shift ? '⇧' : ''}${key}` : `Alt+${binding.shift ? 'Shift+' : ''}${key}`;
  }
  if (isMac) return `⌘${binding.shift ? '⇧' : ''}${key}`;
  return `Ctrl+${binding.shift ? 'Shift+' : ''}${key}`;
}
