import {
  DEFAULT_SHORTCUT_BINDINGS,
  SHORTCUT_ACTION_IDS,
  resolveShortcutBindings,
  type ShortcutBindings,
} from './shortcut-bindings';

export const SHORTCUT_EXPORT_VERSION = 1;
export const SHORTCUT_EXPORT_FILENAME = 'wbfm-shortcuts.json';

export type ShortcutImportResult =
  | { ok: true; bindings: ShortcutBindings; customized: number }
  | { ok: false; reason: 'invalid-json' | 'invalid-format' };

/** 导出当前快捷键配置为可读 JSON（写入前收敛为合法绑定，不写入非法/冲突项） */
export function serializeShortcutBindings(bindings: ShortcutBindings, now = new Date()): string {
  return JSON.stringify(
    {
      version: SHORTCUT_EXPORT_VERSION,
      exportedAt: now.toISOString(),
      bindings: resolveShortcutBindings(bindings),
    },
    null,
    2,
  );
}

/**
 * 解析导出的快捷键配置：
 * - 接受 `{ version, exportedAt, bindings }` 文件或裸 bindings 映射；
 * - 非法 JSON → invalid-json；非对象/数组/无已知动作键 → invalid-format；
 * - 未知/非法/冲突项经 resolveShortcutBindings 回退默认，不阻断导入；customized = 与默认不同的动作数。
 */
export function parseShortcutBindings(raw: string): ShortcutImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'invalid-json' };
  }
  const candidate =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'bindings' in parsed
      ? (parsed as { bindings?: unknown }).bindings
      : parsed;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { ok: false, reason: 'invalid-format' };
  }
  const known = SHORTCUT_ACTION_IDS as readonly string[];
  if (!Object.keys(candidate as Record<string, unknown>).some((key) => known.includes(key))) {
    return { ok: false, reason: 'invalid-format' };
  }
  const bindings = resolveShortcutBindings(candidate);
  const customized = SHORTCUT_ACTION_IDS.filter(
    (action) =>
      JSON.stringify(bindings[action]) !== JSON.stringify(DEFAULT_SHORTCUT_BINDINGS[action]),
  ).length;
  return { ok: true, bindings, customized };
}
