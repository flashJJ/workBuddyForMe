'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { filterCommands, type Command, type CommandGroup } from '@wbfm/shared/command';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useShortcutBindings } from '@/lib/shortcuts/use-shortcut-bindings';
import { useCommands } from './use-commands';
import {
  clearRecentCommands,
  MAX_PINNED_COMMANDS,
  readPinnedCommands,
  readRecentCommands,
  recordRecentCommand,
  togglePinnedCommand,
} from './recent-commands';
import { COMMAND_LISTBOX_ID, CommandList } from './rows/command-list';
import { GROUP_ORDER } from './rows/command-groups';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  navigate: (href: string) => void;
}

/**
 * 命令面板（M5）：Ctrl+K 唤起，模糊搜索内置命令，↑↓ 导航，Enter 执行，Esc 关闭。
 * 基于 Radix Dialog 实现，无外部聚焦陷阱依赖（手动管理 input 与 list 焦点）。
 * 2027-01-02：无搜索词时置顶「已固定」与「最近使用」并去重；右侧固定列可固定/取消固定（最多 8 个）。
 */
export function CommandPalette({ open, onOpenChange, navigate }: CommandPaletteProps) {
  const { t } = useI18n();
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [recent, setRecent] = React.useState<string[]>([]);
  const [pinned, setPinned] = React.useState<string[]>([]);
  const [pinNotice, setPinNotice] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);

  const close = React.useCallback(() => onOpenChange(false), [onOpenChange]);
  const commands = useCommands({ navigate, close });
  const bindings = useShortcutBindings();
  const isMac = React.useMemo(
    () => typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac'),
    [],
  );

  const filtered = React.useMemo(() => filterCommands(commands, query), [commands, query]);

  const pinnedCommands = React.useMemo(() => {
    const list = pinned
      .map((id) => commands.find((cmd) => cmd.id === id))
      .filter((cmd): cmd is Command => Boolean(cmd) && !cmd?.disabled);
    return query.trim() ? filterCommands(list, query) : list;
  }, [query, pinned, commands]);

  // 最近使用置顶（已固定的不再重复出现在最近使用）；搜索时匹配的已固定/最近命令同样优先，其余命令按原分组展示
  const recentCommands = React.useMemo(() => {
    const pinnedShown = new Set(pinnedCommands.map((cmd) => cmd.id));
    const list = recent
      .filter((id) => !pinnedShown.has(id))
      .map((id) => commands.find((cmd) => cmd.id === id))
      .filter((cmd): cmd is Command => Boolean(cmd) && !cmd?.disabled);
    return query.trim() ? filterCommands(list, query) : list;
  }, [query, recent, pinnedCommands, commands]);

  const pinnedIds = React.useMemo(() => new Set(pinned), [pinned]);
  const pinnedCount = React.useMemo(
    () => pinned.filter((id) => commands.some((cmd) => cmd.id === id)).length,
    [pinned, commands],
  );
  const pinLimitReached = pinnedCount >= MAX_PINNED_COMMANDS;
  const shownSpecialIds = React.useMemo(
    () => new Set([...pinnedCommands, ...recentCommands].map((cmd) => cmd.id)),
    [pinnedCommands, recentCommands],
  );

  const run = React.useCallback(
    (cmd: Command) => {
      recordRecentCommand(cmd.id);
      setRecent(readRecentCommands());
      void cmd.action({ navigate, close, conversationId: null });
      // 执行后统一关闭面板：避免「查看快捷键 / 全局检索 / 导出会话 / 桌宠」等命令
      // 的浮层或新窗口被仍在 z-70 的命令面板压住（浮层 z-51），也避免面板滞留。
      close();
    },
    [navigate, close],
  );

  const togglePin = React.useCallback(
    (id: string) => {
      const result = togglePinnedCommand(
        id,
        commands.map((cmd) => cmd.id),
      );
      setPinned(result.pinnedIds);
      setPinNotice(result.ok ? null : t('commandPalette.pinLimit', { count: MAX_PINNED_COMMANDS }));
      inputRef.current?.focus();
    },
    [commands, t],
  );

  const clearRecent = () => {
    clearRecentCommands();
    setRecent([]);
    setPinNotice(null);
    inputRef.current?.focus();
  };

  // 打开时重置状态并聚焦输入框
  React.useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setRecent(readRecentCommands());
      setPinned(readPinnedCommands());
      setPinNotice(null);
      // 下一帧聚焦，避免 Dialog 动画期间焦点抢占
      const t = setTimeout(() => inputRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
  }, [open]);

  // 过滤结果变化时重置选中项
  React.useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // 按 group 分组，保留组内顺序
  const grouped = React.useMemo(() => {
    const map = new Map<CommandGroup, Command[]>();
    for (const cmd of filtered) {
      // 已固定/最近使用单独置顶，避免重复出现（搜索时同样排除）
      if (shownSpecialIds.has(cmd.id)) continue;
      const arr = map.get(cmd.group) ?? [];
      arr.push(cmd);
      map.set(cmd.group, arr);
    }
    return GROUP_ORDER.filter((g) => map.has(g)).map((g) => ({ group: g, items: map.get(g)! }));
  }, [filtered, shownSpecialIds]);

  // 扁平化用于键盘索引（已固定 → 最近使用 → 分组）
  const flat = React.useMemo(
    () => [...pinnedCommands, ...recentCommands, ...grouped.flatMap((g) => g.items)],
    [pinnedCommands, recentCommands, grouped],
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, flat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const cmd = flat[activeIndex];
      if (cmd && !cmd.disabled) {
        run(cmd);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onOpenChange(false);
    }
  };

  // 滚动到选中项
  React.useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const active = list.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (!open) return null;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className="fixed inset-0 z-[70] bg-black/60"
          onClick={() => onOpenChange(false)}
        />
        <DialogPrimitive.Content
          className="fixed left-1/2 top-[20%] z-[71] w-full max-w-xl -translate-x-1/2 overflow-hidden rounded-lg border bg-ui-overlay shadow-2xl"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {/* sr-only 标题：满足 Radix Dialog 的 a11y 名称要求，读屏可播报 */}
          <DialogPrimitive.Title className="sr-only">
            {t('commandPalette.title')}
          </DialogPrimitive.Title>
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPinNotice(null);
              }}
              onKeyDown={handleKeyDown}
              placeholder={t('commandPalette.placeholder')}
              aria-label={t('commandPalette.searchLabel')}
              role="combobox"
              aria-expanded="true"
              aria-haspopup="listbox"
              aria-autocomplete="list"
              aria-controls={COMMAND_LISTBOX_ID}
              aria-activedescendant={
                flat[activeIndex] ? `command-option-${flat[activeIndex].id}` : undefined
              }
              className="min-w-0 flex-1 rounded bg-transparent text-sm placeholder:text-muted-foreground"
              data-testid="command-input"
            />
            {!query.trim() && recentCommands.length > 0 && (
              <button
                type="button"
                data-testid="command-recent-clear"
                aria-label={t('commandPalette.clearRecentAria')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={clearRecent}
                className="shrink-0 rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {t('commandPalette.clearRecent')}
              </button>
            )}
          </div>
          {pinNotice ? (
            <div
              role="status"
              data-testid="command-palette-notice"
              className="border-b px-4 py-1.5 text-xs text-muted-foreground"
            >
              {pinNotice}
            </div>
          ) : null}

          <div ref={listRef} className="max-h-80 overflow-y-auto py-2">
            <CommandList
              query={query}
              flat={flat}
              pinnedCommands={pinnedCommands}
              recentCommands={recentCommands}
              grouped={grouped}
              pinnedIds={pinnedIds}
              pinLimitReached={pinLimitReached}
              activeIndex={activeIndex}
              bindings={bindings}
              isMac={isMac}
              onActivate={setActiveIndex}
              onRun={run}
              onTogglePin={togglePin}
            />
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
