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

describe('UX-06 快捷键绑定模型（通用组 + 侧栏组）', () => {
  it('默认绑定与展示格式：与共享 KEYBOARD_SHORTCUTS 文案一致（含侧栏 Alt 组合）', () => {
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.commandPalette)).toBe('Ctrl + K');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.globalSearch)).toBe('Ctrl + Shift + F');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.shortcutsOverlay)).toBe('Ctrl + /');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.openApprovals)).toBe('Alt + Shift + A');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.openSettings)).toBe('Alt + Shift + S');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.toggleTheme)).toBe('Alt + Shift + T');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.sidebarViewProjects)).toBe('Alt + 1');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.sidebarViewRecent)).toBe('Alt + 2');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.previousConversation)).toBe('Alt + ↑');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.nextConversation)).toBe('Alt + ↓');
    expect(formatBindingKeys(DEFAULT_SHORTCUT_BINDINGS.newConversation)).toBe('Alt + Shift + N');
    expect(formatBindingHint(DEFAULT_SHORTCUT_BINDINGS.commandPalette, false)).toBe('Ctrl+K');
    expect(formatBindingHint(DEFAULT_SHORTCUT_BINDINGS.commandPalette, true)).toBe('⌘K');
    expect(formatBindingHint(DEFAULT_SHORTCUT_BINDINGS.globalSearch, true)).toBe('⌘⇧F');
    expect(formatBindingHint(DEFAULT_SHORTCUT_BINDINGS.sidebarViewProjects, false)).toBe('Alt+1');
    expect(formatBindingHint(DEFAULT_SHORTCUT_BINDINGS.previousConversation, true)).toBe('⌥↑');
    expect(formatBindingHint(DEFAULT_SHORTCUT_BINDINGS.newConversation, false)).toBe('Alt+Shift+N');
    expect(formatBindingHint(DEFAULT_SHORTCUT_BINDINGS.toggleTheme, false)).toBe('Alt+Shift+T');
    expect(isDefaultShortcutBindings(DEFAULT_SHORTCUT_BINDINGS)).toBe(true);
    expect(
      isDefaultShortcutBindings({
        ...DEFAULT_SHORTCUT_BINDINGS,
        commandPalette: { mod: 'ctrl', key: 'p', shift: true },
      }),
    ).toBe(false);
  });

  it('bindingFromShortcutEvent：Ctrl/Cmd 与 Alt 二选一；Shift 保留；/ 归一；方向键归一；非法组合拒绝', () => {
    expect(bindingFromShortcutEvent(key({ ctrlKey: true, key: 'K', code: 'KeyK' }))).toEqual({
      mod: 'ctrl',
      key: 'k',
      shift: false,
    });
    expect(
      bindingFromShortcutEvent(key({ metaKey: true, key: 'P', shiftKey: true, code: 'KeyP' })),
    ).toEqual({ mod: 'ctrl', key: 'p', shift: true });
    expect(
      bindingFromShortcutEvent(key({ ctrlKey: true, key: '?', shiftKey: true, code: 'Slash' })),
    ).toEqual({ mod: 'ctrl', key: '/', shift: false });
    expect(bindingFromShortcutEvent(key({ ctrlKey: true, key: '1', code: 'Digit1' }))).toEqual({
      mod: 'ctrl',
      key: '1',
      shift: false,
    });
    expect(bindingFromShortcutEvent(key({ altKey: true, key: '1', code: 'Digit1' }))).toEqual({
      mod: 'alt',
      key: '1',
      shift: false,
    });
    expect(
      bindingFromShortcutEvent(key({ altKey: true, key: 'ArrowDown', code: 'ArrowDown' })),
    ).toEqual({ mod: 'alt', key: 'arrowdown', shift: false });
    expect(
      bindingFromShortcutEvent(
        key({ altKey: true, shiftKey: true, key: 'N', code: 'KeyN' }),
      ),
    ).toEqual({ mod: 'alt', key: 'n', shift: true });
    // 无修饰 / 同时按 Ctrl+Alt / 非允许键均拒绝
    expect(bindingFromShortcutEvent(key({ key: 'k' }))).toBeNull();
    expect(bindingFromShortcutEvent(key({ ctrlKey: true, altKey: true, key: 'k' }))).toBeNull();
    expect(bindingFromShortcutEvent(key({ ctrlKey: true, key: 'Enter', code: 'Enter' }))).toBeNull();
    expect(bindingFromShortcutEvent(key({ altKey: true, key: 'Escape', code: 'Escape' }))).toBeNull();
  });

  it('eventMatchesShortcutBinding：默认/自定义/Alt 组匹配；修饰族与 Shift 严格区分', () => {
    expect(
      eventMatchesShortcutBinding(key({ ctrlKey: true }), DEFAULT_SHORTCUT_BINDINGS.commandPalette),
    ).toBe(true);
    expect(
      eventMatchesShortcutBinding(key({ metaKey: true }), DEFAULT_SHORTCUT_BINDINGS.commandPalette),
    ).toBe(true);
    expect(
      eventMatchesShortcutBinding(
        key({ metaKey: true, key: 'F', shiftKey: true, code: 'KeyF' }),
        DEFAULT_SHORTCUT_BINDINGS.globalSearch,
      ),
    ).toBe(true);
    expect(
      eventMatchesShortcutBinding(
        key({ ctrlKey: true, key: 'F', code: 'KeyF' }),
        DEFAULT_SHORTCUT_BINDINGS.globalSearch,
      ),
    ).toBe(false);
    expect(
      eventMatchesShortcutBinding(
        key({ altKey: true, key: '2', code: 'Digit2' }),
        DEFAULT_SHORTCUT_BINDINGS.sidebarViewRecent,
      ),
    ).toBe(true);
    expect(
      eventMatchesShortcutBinding(
        key({ ctrlKey: true, key: '2', code: 'Digit2' }),
        DEFAULT_SHORTCUT_BINDINGS.sidebarViewRecent,
      ),
    ).toBe(false);
    expect(
      eventMatchesShortcutBinding(
        key({ altKey: true, key: 'ArrowUp', code: 'ArrowUp' }),
        DEFAULT_SHORTCUT_BINDINGS.previousConversation,
      ),
    ).toBe(true);
    expect(
      eventMatchesShortcutBinding(
        key({ altKey: true, key: 'ArrowDown', code: 'ArrowDown' }),
        DEFAULT_SHORTCUT_BINDINGS.previousConversation,
      ),
    ).toBe(false);
    expect(
      eventMatchesShortcutBinding(
        key({ altKey: true, shiftKey: true, key: 'N', code: 'KeyN' }),
        DEFAULT_SHORTCUT_BINDINGS.newConversation,
      ),
    ).toBe(true);
    expect(
      eventMatchesShortcutBinding(
        key({ altKey: true, key: 'N', code: 'KeyN' }),
        DEFAULT_SHORTCUT_BINDINGS.newConversation,
      ),
    ).toBe(false);
    expect(
      eventMatchesShortcutBinding(
        key({ metaKey: true, key: 'P', shiftKey: true, code: 'KeyP' }),
        { mod: 'ctrl', key: 'p', shift: true },
      ),
    ).toBe(true);
    expect(
      eventMatchesShortcutBinding(
        key({ ctrlKey: true, altKey: true, key: 'k' }),
        DEFAULT_SHORTCUT_BINDINGS.commandPalette,
      ),
    ).toBe(false);
    expect(
      eventMatchesShortcutBinding(key({}), DEFAULT_SHORTCUT_BINDINGS.commandPalette),
    ).toBe(false);
  });

  it('assignShortcutBinding：成功改键；跨组/同组冲突与非法键拒绝且不改原绑定；Ctrl+K 与 Alt+K 不冲突', () => {
    const assigned = assignShortcutBinding(DEFAULT_SHORTCUT_BINDINGS, 'commandPalette', {
      mod: 'ctrl',
      key: 'p',
      shift: true,
    });
    expect(assigned.ok).toBe(true);
    if (assigned.ok) {
      expect(assigned.bindings.commandPalette).toEqual({ mod: 'ctrl', key: 'p', shift: true });
      expect(assigned.bindings.globalSearch).toEqual(DEFAULT_SHORTCUT_BINDINGS.globalSearch);
    }
    const conflict = assignShortcutBinding(DEFAULT_SHORTCUT_BINDINGS, 'commandPalette', {
      mod: 'ctrl',
      key: 'f',
      shift: true,
    });
    expect(conflict).toEqual({ ok: false, reason: 'conflict', conflictWith: 'globalSearch' });
    const crossGroup = assignShortcutBinding(DEFAULT_SHORTCUT_BINDINGS, 'commandPalette', {
      mod: 'alt',
      key: '1',
      shift: false,
    });
    expect(crossGroup).toEqual({ ok: false, reason: 'conflict', conflictWith: 'sidebarViewProjects' });
    const slashConflict = assignShortcutBinding(DEFAULT_SHORTCUT_BINDINGS, 'globalSearch', {
      mod: 'ctrl',
      key: '/',
      shift: false,
    });
    expect(slashConflict).toEqual({
      ok: false,
      reason: 'conflict',
      conflictWith: 'shortcutsOverlay',
    });
    // 不同修饰族可复用同一键
    const altK = assignShortcutBinding(DEFAULT_SHORTCUT_BINDINGS, 'newConversation', {
      mod: 'alt',
      key: 'k',
      shift: false,
    });
    expect(altK.ok).toBe(true);
    expect(
      assignShortcutBinding(DEFAULT_SHORTCUT_BINDINGS, 'commandPalette', {
        mod: 'ctrl',
        key: '?',
        shift: true,
      }),
    ).toEqual({ ok: false, reason: 'invalid' });
  });

  it('resolveShortcutBindings：非法/冲突/损坏内容安全回退默认、兼容旧存储缺 mod、保留合法自定义', () => {
    const custom: ShortcutBindings = {
      commandPalette: { mod: 'ctrl', key: 'p', shift: true },
      globalSearch: { mod: 'ctrl', key: 'g', shift: true },
      shortcutsOverlay: { mod: 'ctrl', key: 'o', shift: true },
      openApprovals: { mod: 'alt', key: 'a', shift: true },
      openSettings: { mod: 'alt', key: 's', shift: true },
      toggleTheme: { mod: 'alt', key: 't', shift: true },
      sidebarViewProjects: { mod: 'alt', key: 'q', shift: false },
      sidebarViewRecent: { mod: 'alt', key: 'w', shift: false },
      previousConversation: { mod: 'alt', key: 'k', shift: false },
      nextConversation: { mod: 'alt', key: 'j', shift: false },
      newConversation: { mod: 'alt', key: 'm', shift: true },
    };
    expect(resolveShortcutBindings(custom)).toEqual(custom);
    // 兼容首版无 mod 的存储（按 Ctrl 处理）
    expect(
      resolveShortcutBindings({ commandPalette: { key: 'x', shift: false } }).commandPalette,
    ).toEqual({ mod: 'ctrl', key: 'x', shift: false });
    // 与另一动作默认值冲突的自定义被丢弃
    expect(
      resolveShortcutBindings({ commandPalette: { mod: 'ctrl', key: 'f', shift: true } })
        .commandPalette,
    ).toEqual({ mod: 'ctrl', key: 'k', shift: false });
    expect(
      resolveShortcutBindings({ commandPalette: { mod: 'alt', key: '1', shift: false } })
        .commandPalette,
    ).toEqual({ mod: 'ctrl', key: 'k', shift: false });
    // 非法键 / 非对象 / null 全部回退默认
    expect(
      resolveShortcutBindings({ commandPalette: { mod: 'ctrl', key: '?', shift: true } })
        .commandPalette,
    ).toEqual({ mod: 'ctrl', key: 'k', shift: false });
    expect(resolveShortcutBindings({ commandPalette: 'nope' })).toEqual(DEFAULT_SHORTCUT_BINDINGS);
    expect(resolveShortcutBindings(null)).toEqual(DEFAULT_SHORTCUT_BINDINGS);
  });

  it('读写/重置与订阅：写入收敛合法值并通知，重置恢复默认', () => {
    const { map, storage } = memoryStorage();
    const listener = vi.fn();
    const unsubscribe = subscribeShortcutBindings(listener);
    expect(readShortcutBindings(storage)).toEqual(DEFAULT_SHORTCUT_BINDINGS);
    writeShortcutBindings(storage, {
      ...DEFAULT_SHORTCUT_BINDINGS,
      commandPalette: { mod: 'ctrl', key: 'p', shift: true },
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(readShortcutBindings(storage).commandPalette).toEqual({
      mod: 'ctrl',
      key: 'p',
      shift: true,
    });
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
