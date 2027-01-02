'use client';

const RECENT_KEY = 'wbfm.commandPalette.recent';
const PINNED_KEY = 'wbfm.commandPalette.pinned';

export const MAX_RECENT_COMMANDS = 5;
export const MAX_PINNED_COMMANDS = 8;

function readIds(key: string, max: number): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const ids: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string' || ids.includes(item)) continue;
      ids.push(item);
      if (ids.length >= max) break;
    }
    return ids;
  } catch {
    return [];
  }
}

function writeIds(key: string, ids: string[]): void {
  try {
    if (ids.length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // 隐私模式/配额异常时静默降级：只影响置顶与最近，不影响命令执行
  }
}

/** v4.17：记录最近执行命令，命令面板打开时置顶 */
export function readRecentCommands(): string[] {
  return readIds(RECENT_KEY, MAX_RECENT_COMMANDS);
}

export function recordRecentCommand(id: string): void {
  const next = [id, ...readRecentCommands().filter((item) => item !== id)].slice(
    0,
    MAX_RECENT_COMMANDS,
  );
  writeIds(RECENT_KEY, next);
}

/** 清空最近使用历史（不影响已固定命令） */
export function clearRecentCommands(): void {
  writeIds(RECENT_KEY, []);
}

/** 已固定命令（按固定顺序，最多 8 个） */
export function readPinnedCommands(): string[] {
  return readIds(PINNED_KEY, MAX_PINNED_COMMANDS);
}

export interface TogglePinnedResult {
  ok: boolean;
  pinned: boolean;
  pinnedIds: string[];
}

/**
 * 固定/取消固定命令：
 * - 已固定则移除；未固定且已达上限返回 ok:false（不写入）；
 * - 传入 validIds 时先剔除已不存在的陈旧 ID，避免占用固定名额。
 */
export function togglePinnedCommand(id: string, validIds?: readonly string[]): TogglePinnedResult {
  const valid = validIds ? new Set(validIds) : null;
  const current = readPinnedCommands().filter((item) => !valid || valid.has(item));
  if (current.includes(id)) {
    const pinnedIds = current.filter((item) => item !== id);
    writeIds(PINNED_KEY, pinnedIds);
    return { ok: true, pinned: false, pinnedIds };
  }
  if (current.length >= MAX_PINNED_COMMANDS) {
    return { ok: false, pinned: false, pinnedIds: current };
  }
  const pinnedIds = [...current, id];
  writeIds(PINNED_KEY, pinnedIds);
  return { ok: true, pinned: true, pinnedIds };
}
