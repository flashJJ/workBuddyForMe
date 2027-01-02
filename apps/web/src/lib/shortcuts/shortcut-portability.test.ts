import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  SHORTCUT_ACTION_IDS,
  type ShortcutBindings,
} from './shortcut-bindings';
import {
  parseShortcutBindings,
  serializeShortcutBindings,
  SHORTCUT_EXPORT_FILENAME,
  SHORTCUT_EXPORT_VERSION,
} from './shortcut-portability';

describe('快捷键配置导出/导入（UX-06 收尾）', () => {
  it('serialize：可读 JSON，含版本/导出时间与收敛后的绑定；默认配置也可导出', () => {
    expect(SHORTCUT_EXPORT_FILENAME).toBe('wbfm-shortcuts.json');
    const custom: ShortcutBindings = {
      ...DEFAULT_SHORTCUT_BINDINGS,
      toggleTheme: { mod: 'alt', key: 'm', shift: true },
    };
    const raw = serializeShortcutBindings(custom, new Date('2027-01-02T00:00:00.000Z'));
    const parsed = JSON.parse(raw) as {
      version: number;
      exportedAt: string;
      bindings: ShortcutBindings;
    };
    expect(parsed.version).toBe(SHORTCUT_EXPORT_VERSION);
    expect(parsed.exportedAt).toBe('2027-01-02T00:00:00.000Z');
    expect(parsed.bindings.toggleTheme).toEqual({ mod: 'alt', key: 'm', shift: true });
    expect(serializeShortcutBindings(DEFAULT_SHORTCUT_BINDINGS)).toContain('"commandPalette"');
  });

  it('parse：导出文件与裸 bindings 均可导入；非法/冲突/未知项回退默认并统计自定义数', () => {
    const exported = serializeShortcutBindings({
      ...DEFAULT_SHORTCUT_BINDINGS,
      openApprovals: { mod: 'ctrl', key: 'a', shift: true },
    });
    const fromFile = parseShortcutBindings(exported);
    expect(fromFile.ok).toBe(true);
    if (fromFile.ok) {
      expect(fromFile.customized).toBe(1);
      expect(fromFile.bindings.openApprovals).toEqual({ mod: 'ctrl', key: 'a', shift: true });
    }

    const rawMap = parseShortcutBindings(
      JSON.stringify({ toggleTheme: { mod: 'alt', key: 'm', shift: true } }),
    );
    expect(rawMap.ok).toBe(true);
    if (rawMap.ok) {
      expect(rawMap.customized).toBe(1);
      expect(rawMap.bindings.toggleTheme).toEqual({ mod: 'alt', key: 'm', shift: true });
      expect(rawMap.bindings.commandPalette).toEqual(DEFAULT_SHORTCUT_BINDINGS.commandPalette);
    }

    // 非法键/冲突项回退默认，不阻断
    const sanitized = parseShortcutBindings(
      JSON.stringify({
        commandPalette: { mod: 'ctrl', key: '?', shift: true },
        toggleTheme: { mod: 'alt', key: 'n', shift: true },
      }),
    );
    expect(sanitized.ok).toBe(true);
    if (sanitized.ok) {
      expect(sanitized.bindings.commandPalette).toEqual(DEFAULT_SHORTCUT_BINDINGS.commandPalette);
      expect(sanitized.bindings.toggleTheme).toEqual(DEFAULT_SHORTCUT_BINDINGS.toggleTheme);
      expect(sanitized.customized).toBe(0);
    }
  });

  it('parse：非法 JSON / 非对象 / 数组 / 无已知动作键分别报错', () => {
    expect(parseShortcutBindings('{bad')).toEqual({ ok: false, reason: 'invalid-json' });
    expect(parseShortcutBindings('null')).toEqual({ ok: false, reason: 'invalid-format' });
    expect(parseShortcutBindings('[]')).toEqual({ ok: false, reason: 'invalid-format' });
    expect(parseShortcutBindings('"text"')).toEqual({ ok: false, reason: 'invalid-format' });
    expect(parseShortcutBindings(JSON.stringify({ foo: 1 }))).toEqual({
      ok: false,
      reason: 'invalid-format',
    });
    expect(parseShortcutBindings(JSON.stringify({ bindings: 'nope' }))).toEqual({
      ok: false,
      reason: 'invalid-format',
    });
    expect(SHORTCUT_ACTION_IDS.length).toBe(11);
  });
});
