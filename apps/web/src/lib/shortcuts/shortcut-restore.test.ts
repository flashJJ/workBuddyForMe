import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  SHORTCUT_BINDINGS_STORAGE_KEY,
  assignShortcutBinding,
  isDefaultShortcutBindings,
  isShortcutActionDefault,
  readShortcutBindings,
  resolveShortcutBindings,
  restoreDefaultShortcutBinding,
  writeShortcutBindings,
  type ShortcutBindings,
} from './shortcut-bindings';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (name: string) => map.get(name) ?? null,
      setItem: (name: string, value: string) => {
        map.set(name, value);
      },
    },
  };
}

describe('快捷键单项恢复默认（UX-06 收尾）', () => {
  it('只还原所选动作，其余自定义保持不变；默认动作再次恢复为空操作', () => {
    const custom: ShortcutBindings = {
      ...DEFAULT_SHORTCUT_BINDINGS,
      commandPalette: { mod: 'ctrl', key: 'p', shift: true },
      toggleTheme: { mod: 'alt', key: 'm', shift: true },
    };
    expect(isShortcutActionDefault(custom, 'commandPalette')).toBe(false);
    expect(isShortcutActionDefault(custom, 'globalSearch')).toBe(true);

    const restored = restoreDefaultShortcutBinding(custom, 'commandPalette');
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.bindings.commandPalette).toEqual(DEFAULT_SHORTCUT_BINDINGS.commandPalette);
    expect(restored.bindings.toggleTheme).toEqual({ mod: 'alt', key: 'm', shift: true });
    expect(isShortcutActionDefault(restored.bindings, 'commandPalette')).toBe(true);
    expect(isShortcutActionDefault(restored.bindings, 'toggleTheme')).toBe(false);
    expect(isDefaultShortcutBindings(restored.bindings)).toBe(false);

    const again = restoreDefaultShortcutBinding(restored.bindings, 'commandPalette');
    expect(again).toEqual({ ok: true, bindings: restored.bindings });
  });

  it('默认键被其他动作占用时返回冲突且不改绑定；占用者恢复后即可还原', () => {
    const relayed: ShortcutBindings = {
      ...DEFAULT_SHORTCUT_BINDINGS,
      shortcutsOverlay: { mod: 'ctrl', key: 'o', shift: true },
    };
    const assigned = assignShortcutBinding(relayed, 'globalSearch', {
      mod: 'ctrl',
      key: '/',
      shift: false,
    });
    expect(assigned.ok).toBe(true);
    if (!assigned.ok) return;
    expect(restoreDefaultShortcutBinding(assigned.bindings, 'shortcutsOverlay')).toEqual({
      ok: false,
      reason: 'conflict',
      conflictWith: 'globalSearch',
    });

    const freed = restoreDefaultShortcutBinding(assigned.bindings, 'globalSearch');
    expect(freed.ok).toBe(true);
    if (!freed.ok) return;
    const then = restoreDefaultShortcutBinding(freed.bindings, 'shortcutsOverlay');
    expect(then.ok).toBe(true);
    if (!then.ok) return;
    expect(isDefaultShortcutBindings(then.bindings)).toBe(true);
  });

  it('resolve 保留「接力/互换默认键」的合法自定义，写入读取往返不丢失', () => {
    const relayed: ShortcutBindings = {
      ...DEFAULT_SHORTCUT_BINDINGS,
      shortcutsOverlay: { mod: 'ctrl', key: 'o', shift: true },
      globalSearch: { mod: 'ctrl', key: '/', shift: false },
    };
    expect(resolveShortcutBindings(relayed)).toEqual(relayed);
    const swapped: ShortcutBindings = {
      ...DEFAULT_SHORTCUT_BINDINGS,
      commandPalette: DEFAULT_SHORTCUT_BINDINGS.globalSearch,
      globalSearch: DEFAULT_SHORTCUT_BINDINGS.commandPalette,
    };
    expect(resolveShortcutBindings(swapped)).toEqual(swapped);

    const { map, storage } = memoryStorage();
    writeShortcutBindings(storage, relayed);
    expect(map.has(SHORTCUT_BINDINGS_STORAGE_KEY)).toBe(true);
    expect(readShortcutBindings(storage)).toEqual(relayed);
  });
});

describe('resolveShortcutBindings：非法/重复内容安全回退，合法自定义保留', () => {
  it('非法/冲突/损坏内容回退默认、兼容旧存储缺 mod、保留合法自定义', () => {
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
    // 与另一动作默认值冲突且占用者未改键：自定义被丢弃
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

  it('重复键：自身默认键优先，其次动作顺序靠前者；被淘汰者回退默认后继续收敛', () => {
    // 命令面板抢占全局检索的默认键，但全局检索本身使用默认 → 保留全局检索，命令面板回退
    const stolen = resolveShortcutBindings({
      commandPalette: { mod: 'ctrl', key: 'f', shift: true },
      globalSearch: { mod: 'ctrl', key: 'f', shift: true },
    });
    expect(stolen.commandPalette).toEqual(DEFAULT_SHORTCUT_BINDINGS.commandPalette);
    expect(stolen.globalSearch).toEqual(DEFAULT_SHORTCUT_BINDINGS.globalSearch);

    // 两个自定义抢同一个非默认键 → 顺序靠前的命令面板保留，切换主题回退
    const collided = resolveShortcutBindings({
      commandPalette: { mod: 'ctrl', key: 'j', shift: true },
      toggleTheme: { mod: 'ctrl', key: 'j', shift: true },
    });
    expect(collided.commandPalette).toEqual({ mod: 'ctrl', key: 'j', shift: true });
    expect(collided.toggleTheme).toEqual(DEFAULT_SHORTCUT_BINDINGS.toggleTheme);

    // 命令面板抢占切换主题的默认键，而切换主题显式保留默认 → 自身默认优先
    const ownDefault = resolveShortcutBindings({
      commandPalette: { mod: 'alt', key: 't', shift: true },
      toggleTheme: { mod: 'alt', key: 't', shift: true },
    });
    expect(ownDefault.toggleTheme).toEqual(DEFAULT_SHORTCUT_BINDINGS.toggleTheme);
    expect(ownDefault.commandPalette).toEqual(DEFAULT_SHORTCUT_BINDINGS.commandPalette);
  });
});
