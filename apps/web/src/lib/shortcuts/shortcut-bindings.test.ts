import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  SHORTCUT_BINDINGS_STORAGE_KEY,
  assignShortcutBinding,
  bindingFromShortcutEvent,
  eventMatchesShortcutBinding,
  formatBindingHint,
  formatBindingKeys,
  isDefaultShortcutBindings,
  readShortcutBindings,
  resetShortcutBindings,
  resolveShortcutBindings,
  subscribeShortcutBindings,
  writeShortcutBindings,
  type ShortcutBindings,
  type ShortcutKeyLike,
} from './shortcut-bindings';

const key = (overrides: Partial<ShortcutKeyLike>): ShortcutKeyLike => ({
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  key: 'k',
  code: 'KeyK',
  ...overrides,
});

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (name: string) => map.get(name) ?? null,
      setItem: (name: string, value: string) => {
        map.set(name, value);
      },
      removeItem: (name: string) => {
        map.delete(name);
      },
    },
  };
}

describe('UX-06 快捷键绑定模型', () => {
  it('默认绑定与展示格式：与共享 KEYBOARD_SHORTCUTS 文案一致（Ctrl + K / Ctrl + Shift + F / Ctrl + /）', () => {
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.commandPalette)).toBe('Ctrl + K');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.globalSearch)).toBe('Ctrl + Shift + F');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.shortcutsOverlay)).toBe('Ctrl + /');
    expect(formatBindingHint(DEFAULT_SHORTCUT_BINDINGS.commandPalette, false)).toBe('Ctrl+K');
    expect(formatBindingHint(DEFAULT_SHORTCUT_BINDINGS.commandPalette, true)).toBe('⌘K');
    expect(formatBindingHint(DEFAULT_SHORTCUT_BINDINGS.globalSearch, true)).toBe('⌘⇧F');
    expect(isDefaultShortcutBindings(DEFAULT_SHORTCUT_BINDINGS)).toBe(true);
    expect(
      isDefaultShortcutBindings({
        ...DEFAULT_SHORTCUT_BINDINGS,
        commandPalette: { key: 'p', shift: true },
      }),
    ).toBe(false);
  });

  it('bindingFromShortcutEvent：Ctrl/Cmd 均可；Shift 保留；/ 兼容 ? 与 code=Slash；无修饰键/Alt/非字符键返回 null', () => {
    expect(bindingFromShortcutEvent(key({ ctrlKey: true, key: 'K', code: 'KeyK' }))).toEqual({
      key: 'k',
      shift: false,
    });
    expect(bindingFromShortcutEvent(key({ metaKey: true, key: 'P', shiftKey: true, code: 'KeyP' }))).toEqual({
      key: 'p',
      shift: true,
    });
    expect(
      bindingFromShortcutEvent(key({ ctrlKey: true, key: '?', shiftKey: true, code: 'Slash' })),
    ).toEqual({ key: '/', shift: false });
    expect(bindingFromShortcutEvent(key({ ctrlKey: true, key: '1', code: 'Digit1' }))).toEqual({
      key: '1',
      shift: false,
    });
    expect(bindingFromShortcutEvent(key({ key: 'k' }))).toBeNull();
    expect(bindingFromShortcutEvent(key({ ctrlKey: true, altKey: true, key: 'k' }))).toBeNull();
    expect(bindingFromShortcutEvent(key({ ctrlKey: true, key: 'Enter', code: 'Enter' }))).toBeNull();
  });

  it('eventMatchesShortcutBinding：默认/自定义均可匹配；Shift 严格区分；Alt/无修饰键不匹配', () => {
    expect(eventMatchesShortcutBinding(key({ ctrlKey: true }), DEFAULT_SHORTCUT_BINDINGS.commandPalette)).toBe(true);
    expect(eventMatchesShortcutBinding(key({ metaKey: true }), DEFAULT_SHORTCUT_BINDINGS.commandPalette)).toBe(true);
    expect(
      eventMatchesShortcutBinding(
        key({ metaKey: true, key: 'F', shiftKey: true, code: 'KeyF' }),
        DEFAULT_SHORTCUT_BINDINGS.globalSearch,
      ),
    ).toBe(true);
    expect(eventMatchesShortcutBinding(key({ ctrlKey: true, key: 'F', code: 'KeyF' }), DEFAULT_SHORTCUT_BINDINGS.globalSearch)).toBe(false);
    expect(
      eventMatchesShortcutBinding(
        key({ ctrlKey: true, key: '?', shiftKey: true, code: 'Slash' }),
        DEFAULT_SHORTCUT_BINDINGS.shortcutsOverlay,
      ),
    ).toBe(true);
    expect(
      eventMatchesShortcutBinding(
        key({ metaKey: true, key: 'P', shiftKey: true, code: 'KeyP' }),
        { key: 'p', shift: true },
      ),
    ).toBe(true);
    expect(eventMatchesShortcutBinding(key({ ctrlKey: true, shiftKey: true }), { key: 'k', shift: false })).toBe(false);
    expect(eventMatchesShortcutBinding(key({ ctrlKey: true, altKey: true }), DEFAULT_SHORTCUT_BINDINGS.commandPalette)).toBe(false);
    expect(eventMatchesShortcutBinding(key({}), DEFAULT_SHORTCUT_BINDINGS.commandPalette)).toBe(false);
  });

  it('assignShortcutBinding：成功改键；与其他动作冲突/非法键拒绝且不改原绑定', () => {
    const assigned = assignShortcutBinding(DEFAULT_SHORTCUT_BINDINGS, 'commandPalette', {
      key: 'p',
      shift: true,
    });
    expect(assigned.ok).toBe(true);
    if (assigned.ok) {
      expect(assigned.bindings.commandPalette).toEqual({ key: 'p', shift: true });
      expect(assigned.bindings.globalSearch).toEqual(DEFAULT_SHORTCUT_BINDINGS.globalSearch);
    }
    const conflict = assignShortcutBinding(DEFAULT_SHORTCUT_BINDINGS, 'commandPalette', {
      key: 'f',
      shift: true,
    });
    expect(conflict).toEqual({ ok: false, reason: 'conflict', conflictWith: 'globalSearch' });
    const slashConflict = assignShortcutBinding(DEFAULT_SHORTCUT_BINDINGS, 'globalSearch', {
      key: '/',
      shift: false,
    });
    expect(slashConflict).toEqual({ ok: false, reason: 'conflict', conflictWith: 'shortcutsOverlay' });
    expect(assignShortcutBinding(DEFAULT_SHORTCUT_BINDINGS, 'commandPalette', { key: '?', shift: true })).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('resolveShortcutBindings：非法/冲突/损坏内容安全回退默认，保留合法自定义', () => {
    const custom: ShortcutBindings = {
      commandPalette: { key: 'p', shift: true },
      globalSearch: { key: 'g', shift: true },
      shortcutsOverlay: { key: 'o', shift: true },
    };
    expect(resolveShortcutBindings(custom)).toEqual(custom);
    expect(resolveShortcutBindings({ commandPalette: { key: 'x', shift: false } }).commandPalette).toEqual({
      key: 'x',
      shift: false,
    });
    // 与另一动作默认值冲突的自定义被丢弃
    expect(resolveShortcutBindings({ commandPalette: { key: 'f', shift: true } }).commandPalette).toEqual({
      key: 'k',
      shift: false,
    });
    // 非法键 / 非对象 / null 全部回退默认
    expect(resolveShortcutBindings({ commandPalette: { key: '?', shift: true } }).commandPalette).toEqual({
      key: 'k',
      shift: false,
    });
    expect(resolveShortcutBindings({ commandPalette: 'nope' })).toEqual(DEFAULT_SHORTCUT_BINDINGS);
    expect(resolveShortcutBindings(null)).toEqual(DEFAULT_SHORTCUT_BINDINGS);
  });

  it('读写/重置与订阅：写入收敛合法值并通知，重置恢复默认', () => {
    const { map, storage } = memoryStorage();
    const listener = vi.fn();
    const unsubscribe = subscribeShortcutBindings(listener);
    expect(readShortcutBindings(storage)).toEqual(DEFAULT_SHORTCUT_BINDINGS);
    writeShortcutBindings(storage, {
      commandPalette: { key: 'p', shift: true },
      globalSearch: { key: 'f', shift: true },
      shortcutsOverlay: { key: '/', shift: false },
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(readShortcutBindings(storage).commandPalette).toEqual({ key: 'p', shift: true });
    expect(map.has(SHORTCUT_BINDINGS_STORAGE_KEY)).toBe(true);
    resetShortcutBindings(storage);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(readShortcutBindings(storage)).toEqual(DEFAULT_SHORTCUT_BINDINGS);
    expect(map.has(SHORTCUT_BINDINGS_STORAGE_KEY)).toBe(false);
    unsubscribe();
    writeShortcutBindings(storage, DEFAULT_SHORTCUT_BINDINGS);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
