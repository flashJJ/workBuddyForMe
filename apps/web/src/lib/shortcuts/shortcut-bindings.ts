/**
 * UX-06：窗口内主快捷键自定义（命令面板 / 全局检索 / 快捷键浮层）。
 *
 * - 绑定格式：Mod（Ctrl 或 Cmd）+ 可选 Shift + 单个字母/数字 或 `/`；
 * - 仅自定义上述三个主快捷键；侧栏/舞台等其余快捷键保持固定（浮层内注明）；
 * - 持久化在 localStorage（与设置页收藏/最近一致），跨会话保留；
 * - 冲突检测：同一组合键不能被两个动作占用；默认值彼此不冲突；
 * - 非法/冲突的存储内容在读取时安全回退默认，不阻断页面。
 */

export type ShortcutActionId = 'commandPalette' | 'globalSearch' | 'shortcutsOverlay';

export interface ShortcutBinding {
  /** 小写字母 / 数字 / `/` */
  key: string;
  shift: boolean;
}

export type ShortcutBindings = Record<ShortcutActionId, ShortcutBinding>;

export const SHORTCUT_BINDINGS_STORAGE_KEY = 'wbfm.shortcuts.bindings.v1';

export const SHORTCUT_ACTION_IDS: readonly ShortcutActionId[] = [
  'commandPalette',
  'globalSearch',
  'shortcutsOverlay',
];

export const DEFAULT_SHORTCUT_BINDINGS: ShortcutBindings = {
  commandPalette: { key: 'k', shift: false },
  globalSearch: { key: 'f', shift: true },
  shortcutsOverlay: { key: '/', shift: false },
};

export interface ShortcutKeyLike {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  key: string;
  code?: string;
}

const ALLOWED_KEY = /^[a-z0-9/]$/;

const signatureOf = (binding: ShortcutBinding) => `${binding.shift ? 'S+' : ''}${binding.key}`;

/** 归一化事件键：`/` 兼容 Ctrl+/ 与 Ctrl+Shift+/（key='?'，code='Slash'） */
export function normalizeShortcutEventKey(event: ShortcutKeyLike): string | null {
  if (event.code === 'Slash') return '/';
  const key = String(event.key).toLowerCase();
  return ALLOWED_KEY.test(key) ? key : null;
}

/** 从键盘事件得到绑定；无 Ctrl/Cmd、带 Alt 或非允许键返回 null */
export function bindingFromShortcutEvent(event: ShortcutKeyLike): ShortcutBinding | null {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) return null;
  const key = normalizeShortcutEventKey(event);
  if (!key) return null;
  return { key, shift: key === '/' ? false : Boolean(event.shiftKey) };
}

/** 判断键盘事件是否匹配绑定（默认绑定与自定义绑定共用） */
export function eventMatchesShortcutBinding(
  event: ShortcutKeyLike,
  binding: ShortcutBinding,
): boolean {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) return false;
  const key = normalizeShortcutEventKey(event);
  if (key !== binding.key) return false;
  const shift = key === '/' ? false : Boolean(event.shiftKey);
  return shift === binding.shift;
}

function sanitizeBinding(raw: unknown): ShortcutBinding | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { key?: unknown; shift?: unknown };
  if (typeof value.key !== 'string') return null;
  const key = value.key.toLowerCase();
  if (!ALLOWED_KEY.test(key)) return null;
  return { key, shift: key === '/' ? false : Boolean(value.shift) };
}

/** 读取/校验存储；非法或与其他动作冲突的条目回退默认值，保证三项始终可用且不重复 */
export function resolveShortcutBindings(raw: unknown): ShortcutBindings {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const result: ShortcutBindings = { ...DEFAULT_SHORTCUT_BINDINGS };
  const used = new Set<string>(SHORTCUT_ACTION_IDS.map((id) => signatureOf(result[id])));
  for (const action of SHORTCUT_ACTION_IDS) {
    const candidate = sanitizeBinding(source[action]);
    if (!candidate) continue;
    const currentSignature = signatureOf(result[action]);
    const nextSignature = signatureOf(candidate);
    if (nextSignature === currentSignature) continue;
    if (used.has(nextSignature)) continue;
    used.delete(currentSignature);
    used.add(nextSignature);
    result[action] = candidate;
  }
  return result;
}

export function readShortcutBindings(storage: Pick<Storage, 'getItem'> | null): ShortcutBindings {
  if (!storage) return DEFAULT_SHORTCUT_BINDINGS;
  try {
    const raw = storage.getItem(SHORTCUT_BINDINGS_STORAGE_KEY);
    return raw ? resolveShortcutBindings(JSON.parse(raw)) : DEFAULT_SHORTCUT_BINDINGS;
  } catch {
    return DEFAULT_SHORTCUT_BINDINGS;
  }
}

export type ShortcutBindingUpdateResult =
  | { ok: true; bindings: ShortcutBindings }
  | { ok: false; reason: 'invalid' | 'conflict'; conflictWith?: ShortcutActionId };

/** 尝试把某动作改为新绑定；与其余动作冲突或键非法时拒绝（不改动原绑定） */
export function assignShortcutBinding(
  bindings: ShortcutBindings,
  action: ShortcutActionId,
  candidate: ShortcutBinding,
): ShortcutBindingUpdateResult {
  const next = sanitizeBinding(candidate);
  if (!next) return { ok: false, reason: 'invalid' };
  const nextSignature = signatureOf(next);
  for (const other of SHORTCUT_ACTION_IDS) {
    if (other === action) continue;
    if (signatureOf(bindings[other]) === nextSignature) {
      return { ok: false, reason: 'conflict', conflictWith: other };
    }
  }
  return { ok: true, bindings: { ...bindings, [action]: next } };
}

const listeners = new Set<() => void>();

export function subscribeShortcutBindings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyShortcutBindings(): void {
  for (const listener of [...listeners]) listener();
}

export function writeShortcutBindings(
  storage: Pick<Storage, 'setItem'> | null,
  bindings: ShortcutBindings,
): void {
  // 写入前再次收敛，避免绕过 assignShortcutBinding 的非法/冲突输入进入存储
  const safe = resolveShortcutBindings(bindings);
  try {
    storage?.setItem(SHORTCUT_BINDINGS_STORAGE_KEY, JSON.stringify(safe));
  } catch {
    // 隐私模式/配额不足时仅本次会话生效（内存态由调用方持有）
  }
  notifyShortcutBindings();
}

/** 恢复默认并通知订阅者 */
export function resetShortcutBindings(storage: Pick<Storage, 'removeItem'> | null): void {
  try {
    storage?.removeItem(SHORTCUT_BINDINGS_STORAGE_KEY);
  } catch {
    // 忽略存储异常
  }
  notifyShortcutBindings();
}

export function isDefaultShortcutBindings(bindings: ShortcutBindings): boolean {
  return SHORTCUT_ACTION_IDS.every(
    (action) => signatureOf(bindings[action]) === signatureOf(DEFAULT_SHORTCUT_BINDINGS[action]),
  );
}

/** 浮层/设置展示格式：`Ctrl + Shift + F`（默认值与 shared KEYBOARD_SHORTCUTS 文案完全一致） */
export function formatBindingKeys(binding: ShortcutBinding): string {
  const key = binding.key === '/' ? '/' : binding.key.toUpperCase();
  return `Ctrl + ${binding.shift ? 'Shift + ' : ''}${key}`;
}

/** 提示文案格式：非 mac `Ctrl+K` / `Ctrl+Shift+F`；mac `⌘K` / `⌘⇧F` */
export function formatBindingHint(binding: ShortcutBinding, isMac: boolean): string {
  const key = binding.key === '/' ? '/' : binding.key.toUpperCase();
  if (isMac) return `⌘${binding.shift ? '⇧' : ''}${key}`;
  return `Ctrl+${binding.shift ? 'Shift+' : ''}${key}`;
}
