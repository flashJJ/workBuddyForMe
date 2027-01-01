import { describe, expect, it } from 'vitest';
import { isCommandPaletteShortcut, isShortcutsOverlayShortcut } from './window-shortcuts';

function key(
  overrides: Partial<{ ctrlKey: boolean; metaKey: boolean; key: string; code: string }> = {},
) {
  return { ctrlKey: false, metaKey: false, key: '', code: '', ...overrides };
}

describe('窗口内快捷键匹配（UX-06）', () => {
  it('Ctrl/Cmd + K 唤起命令面板；无修饰键与其他键不触发', () => {
    expect(isCommandPaletteShortcut(key({ ctrlKey: true, key: 'k' }))).toBe(true);
    expect(isCommandPaletteShortcut(key({ metaKey: true, key: 'K' }))).toBe(true);
    expect(isCommandPaletteShortcut(key({ key: 'k' }))).toBe(false);
    expect(isCommandPaletteShortcut(key({ ctrlKey: true, key: 'j' }))).toBe(false);
  });

  it('Ctrl/Cmd + / 唤起快捷键浮层；兼容 Shift 产生的 ? 与 code=Slash', () => {
    expect(isShortcutsOverlayShortcut(key({ ctrlKey: true, key: '/', code: 'Slash' }))).toBe(true);
    expect(isShortcutsOverlayShortcut(key({ metaKey: true, key: '/' }))).toBe(true);
    expect(isShortcutsOverlayShortcut(key({ ctrlKey: true, key: '?', code: 'Slash' }))).toBe(true);
    expect(isShortcutsOverlayShortcut(key({ key: '/' }))).toBe(false);
    expect(isShortcutsOverlayShortcut(key({ ctrlKey: true, key: 'k' }))).toBe(false);
  });
});
