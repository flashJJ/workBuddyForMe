/**
 * 窗口内快捷键匹配（UX-06）。
 *
 * 系统级全局热键只保留 Ctrl+Alt+Esc 急停（apps/desktop/src/main/global-shortcuts.ts）；
 * Ctrl+K（命令面板）与 Ctrl+/（快捷键浮层）仅在 WBFM 窗口聚焦时由渲染层处理，
 * 不在后台抢占其他应用的焦点。匹配规则同时兼容 Ctrl（Windows/Linux）与 Cmd（macOS）。
 */
type KeyEventLike = Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'key' | 'code'>;

/** Ctrl/Cmd + K：打开/关闭命令面板 */
export function isCommandPaletteShortcut(event: KeyEventLike): boolean {
  return (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k';
}

/** Ctrl/Cmd + /：打开/关闭快捷键浮层（兼容 Ctrl+Shift+/ 产生的 '?' 与 code='Slash'） */
export function isShortcutsOverlayShortcut(event: KeyEventLike): boolean {
  return (event.ctrlKey || event.metaKey) && (event.key === '/' || event.code === 'Slash');
}
