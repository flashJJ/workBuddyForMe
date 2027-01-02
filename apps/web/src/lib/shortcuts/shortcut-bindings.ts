/**
 * UX-06：窗口内快捷键自定义（通用组 6 项 + 侧栏组 5 项，共 11 项）。
 *
 * - 绑定格式：修饰键为 Mod（Ctrl/Cmd）或 Alt 二选一 + 可选 Shift + 单个字母/数字/`/` 或 ↑/↓；
 * - 可自定义：命令面板、全局检索、快捷键浮层、审批中心、设置、切换主题、项目视图、最近视图、上/下一条会话、新建对话；
 *   对话/命令面板/舞台等其余快捷键与系统级急停（Ctrl+Alt+Esc）保持固定（浮层内注明）；
 * - 持久化在 localStorage（与设置页收藏/最近一致），跨会话保留；
 * - 冲突检测：相同修饰族+键+Shift 不能被两个动作占用（Ctrl+K 与 Alt+K 不冲突）；
 * - 可单项恢复默认（restoreDefaultShortcutBinding）：默认键被其他动作占用时拒绝并指出占用者；
 * - 非法/重复的存储内容在读取时安全回退默认，不阻断页面；合法且互不重复的自定义（含交换/接力默认键）完整保留；
 *   旧存储缺 mod 时按 Ctrl 兼容读取。
 */

export type ShortcutActionId =
  | 'commandPalette'
  | 'globalSearch'
  | 'shortcutsOverlay'
  | 'openApprovals'
  | 'openSettings'
  | 'toggleTheme'
  | 'sidebarViewProjects'
  | 'sidebarViewRecent'
  | 'previousConversation'
  | 'nextConversation'
  | 'newConversation';

export type ShortcutModifier = 'ctrl' | 'alt';

export interface ShortcutBinding {
  /** ctrl = Ctrl/Cmd；alt = Alt */
  mod: ShortcutModifier;
  /** 小写字母 / 数字 / `/` / `arrowup` / `arrowdown` */
  key: string;
  shift: boolean;
}

export type ShortcutBindings = Record<ShortcutActionId, ShortcutBinding>;

export const SHORTCUT_BINDINGS_STORAGE_KEY = 'wbfm.shortcuts.bindings.v1';

export const SHORTCUT_ACTION_IDS: readonly ShortcutActionId[] = [
  'commandPalette',
  'globalSearch',
  'shortcutsOverlay',
  'openApprovals',
  'openSettings',
  'toggleTheme',
  'sidebarViewProjects',
  'sidebarViewRecent',
  'previousConversation',
  'nextConversation',
  'newConversation',
];

export const DEFAULT_SHORTCUT_BINDINGS: ShortcutBindings = {
  commandPalette: { mod: 'ctrl', key: 'k', shift: false },
  globalSearch: { mod: 'ctrl', key: 'f', shift: true },
  shortcutsOverlay: { mod: 'ctrl', key: '/', shift: false },
  openApprovals: { mod: 'alt', key: 'a', shift: true },
  openSettings: { mod: 'alt', key: 's', shift: true },
  toggleTheme: { mod: 'alt', key: 't', shift: true },
  sidebarViewProjects: { mod: 'alt', key: '1', shift: false },
  sidebarViewRecent: { mod: 'alt', key: '2', shift: false },
  previousConversation: { mod: 'alt', key: 'arrowup', shift: false },
  nextConversation: { mod: 'alt', key: 'arrowdown', shift: false },
  newConversation: { mod: 'alt', key: 'n', shift: true },
};

export interface ShortcutKeyLike {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  key: string;
  code?: string;
}

const ALLOWED_KEY = /^(?:[a-z0-9/]|arrowup|arrowdown)$/;

const signatureOf = (binding: ShortcutBinding) =>
  `${binding.mod}:${binding.shift ? 'S+' : ''}${binding.key}`;

/** 归一化事件键：`/` 兼容 Ctrl+/ 与 Ctrl+Shift+/（key='?'，code='Slash'）；方向键归为 arrowup/arrowdown */
export function normalizeShortcutEventKey(event: ShortcutKeyLike): string | null {
  if (event.key === 'ArrowUp') return 'arrowup';
  if (event.key === 'ArrowDown') return 'arrowdown';
  if (event.code === 'Slash') return '/';
  const key = String(event.key).toLowerCase();
  return ALLOWED_KEY.test(key) ? key : null;
}

/** 归一化事件修饰族：Ctrl/Cmd 与 Alt 恰好一个 → ctrl/alt；无修饰或同时按下返回 null */
function modifierFromEvent(event: ShortcutKeyLike): ShortcutModifier | null {
  const mod = Boolean(event.ctrlKey || event.metaKey);
  const alt = Boolean(event.altKey);
  if (mod === alt) return null;
  return alt ? 'alt' : 'ctrl';
}

/** 从键盘事件得到绑定；无有效修饰/非允许键返回 null */
export function bindingFromShortcutEvent(event: ShortcutKeyLike): ShortcutBinding | null {
  const mod = modifierFromEvent(event);
  if (!mod) return null;
  const key = normalizeShortcutEventKey(event);
  if (!key) return null;
  return { mod, key, shift: key === '/' ? false : Boolean(event.shiftKey) };
}

/** 判断键盘事件是否匹配绑定（默认绑定与自定义绑定共用） */
export function eventMatchesShortcutBinding(
  event: ShortcutKeyLike,
  binding: ShortcutBinding,
): boolean {
  const mod = modifierFromEvent(event);
  if (!mod || mod !== binding.mod) return false;
  const key = normalizeShortcutEventKey(event);
  if (key !== binding.key) return false;
  const shift = key === '/' ? false : Boolean(event.shiftKey);
  return shift === binding.shift;
}

function sanitizeBinding(raw: unknown): ShortcutBinding | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { mod?: unknown; key?: unknown; shift?: unknown };
  if (typeof value.key !== 'string') return null;
  const key = value.key.toLowerCase();
  if (!ALLOWED_KEY.test(key)) return null;
  // 兼容首版存储（无 mod 字段）：按 Ctrl/Cmd 处理
  const mod: ShortcutModifier = value.mod === 'alt' ? 'alt' : 'ctrl';
  return { mod, key, shift: key === '/' ? false : Boolean(value.shift) };
}

/**
 * 读取/校验存储：非法条目回退默认；先保留所有格式合法且互不重复的自定义（包括「A 改走 B 的默认键、
 * B 同时改到别处」的接力，以及互换默认键），仅对重复键消解冲突——自身默认键优先，其次动作顺序靠前者，
 * 其余回退默认后继续检查，保证所有动作始终可用且不重复。
 */
export function resolveShortcutBindings(raw: unknown): ShortcutBindings {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const result: ShortcutBindings = { ...DEFAULT_SHORTCUT_BINDINGS };
  for (const action of SHORTCUT_ACTION_IDS) {
    const candidate = sanitizeBinding(source[action]);
    if (candidate && signatureOf(candidate) !== signatureOf(DEFAULT_SHORTCUT_BINDINGS[action])) {
      result[action] = candidate;
    }
  }
  // 每轮至少让一个自定义项回退默认（自定义数单调减少），因此最多 len+1 轮必然稳定
  for (let pass = 0; pass <= SHORTCUT_ACTION_IDS.length; pass += 1) {
    const owners = new Map<string, ShortcutActionId[]>();
    for (const action of SHORTCUT_ACTION_IDS) {
      const signature = signatureOf(result[action]);
      owners.set(signature, [...(owners.get(signature) ?? []), action]);
    }
    let changed = false;
    for (const group of owners.values()) {
      if (group.length < 2) continue;
      const keep =
        group.find((action) => isShortcutActionDefault(result, action)) ?? group[0];
      for (const action of group) {
        if (action === keep) continue;
        result[action] = DEFAULT_SHORTCUT_BINDINGS[action];
        changed = true;
      }
    }
    if (!changed) break;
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

/** 将单个动作恢复为默认绑定；默认键被其他动作占用时返回 conflict（不改动其他动作） */
export function restoreDefaultShortcutBinding(
  bindings: ShortcutBindings,
  action: ShortcutActionId,
): ShortcutBindingUpdateResult {
  return assignShortcutBinding(bindings, action, DEFAULT_SHORTCUT_BINDINGS[action]);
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

/** 某动作当前是否使用默认绑定 */
export function isShortcutActionDefault(
  bindings: ShortcutBindings,
  action: ShortcutActionId,
): boolean {
  return signatureOf(bindings[action]) === signatureOf(DEFAULT_SHORTCUT_BINDINGS[action]);
}

export function isDefaultShortcutBindings(bindings: ShortcutBindings): boolean {
  return SHORTCUT_ACTION_IDS.every((action) => isShortcutActionDefault(bindings, action));
}
