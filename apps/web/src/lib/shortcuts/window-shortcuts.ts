/**
 * 窗口内快捷键匹配（UX-06）。
 *
 * 系统级全局热键只保留 Ctrl+Alt+Esc 急停（apps/desktop/src/main/global-shortcuts.ts）；
 * Ctrl+K（命令面板）与 Ctrl+/（快捷键浮层）仅在 WBFM 窗口聚焦时由渲染层处理，
 * 不在后台抢占其他应用的焦点。匹配规则同时兼容 Ctrl（Windows/Linux）与 Cmd（macOS）。
 */
import {
  DEFAULT_SHORTCUT_BINDINGS,
  eventMatchesShortcutBinding,
  type ShortcutActionId,
  type ShortcutBindings,
} from './shortcut-bindings';

type KeyEventLike = Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'key' | 'code'> &
  Partial<Pick<KeyboardEvent, 'shiftKey' | 'altKey'>>;

/** 按当前绑定（默认或自定义）判断事件是否触发指定窗口内快捷键动作 */
export function matchesShortcutAction(
  event: KeyEventLike,
  action: ShortcutActionId,
  bindings: ShortcutBindings = DEFAULT_SHORTCUT_BINDINGS,
): boolean {
  return eventMatchesShortcutBinding(
    {
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey ?? false,
      altKey: event.altKey ?? false,
      key: event.key,
      code: event.code,
    },
    bindings[action],
  );
}

/** Ctrl/Cmd + K（默认；用户可改键）：打开/关闭命令面板 */
export function isCommandPaletteShortcut(event: KeyEventLike): boolean {
  return matchesShortcutAction(event, 'commandPalette');
}

/** Ctrl/Cmd + /（默认；用户可改键）：打开/关闭快捷键浮层 */
export function isShortcutsOverlayShortcut(event: KeyEventLike): boolean {
  return matchesShortcutAction(event, 'shortcutsOverlay');
}
