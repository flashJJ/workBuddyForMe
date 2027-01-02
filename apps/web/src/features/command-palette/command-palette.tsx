'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { filterCommands, type Command, type CommandGroup } from '@wbfm/shared/command';
import type { MessageKey } from '@wbfm/shared/i18n';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  formatBindingHint,
  type ShortcutActionId,
} from '@/lib/shortcuts/shortcut-bindings';
import { useShortcutBindings } from '@/lib/shortcuts/use-shortcut-bindings';
import { commandIconFor, useCommands } from './use-commands';
import { readRecentCommands, recordRecentCommand } from './recent-commands';

const GROUP_LABEL_KEYS: Record<CommandGroup, MessageKey> = {
  help: 'commandPalette.groups.help',
  navigation: 'commandPalette.groups.navigation',
  create: 'commandPalette.groups.create',
  conversation: 'commandPalette.groups.conversation',
  assistant: 'commandPalette.groups.assistant',
  settings: 'commandPalette.groups.settings',
  update: 'commandPalette.groups.update',
};

const GROUP_ORDER: CommandGroup[] = ['help', 'navigation', 'create', 'conversation', 'assistant', 'settings', 'update'];

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  navigate: (href: string) => void;
}

/**
 * 命令面板（M5）：Ctrl+K 唤起，模糊搜索内置命令，↑↓ 导航，Enter 执行，Esc 关闭。
 * 基于 Radix Dialog 实现，无外部聚焦陷阱依赖（手动管理 input 与 list 焦点）。
 */
const LISTBOX_ID = 'command-palette-listbox';

/** 支持键盘直达的命令：在行尾显示当前实际绑定（随自定义实时变化） */
const COMMAND_SHORTCUT_ACTIONS: Partial<Record<string, ShortcutActionId>> = {
  'help:shortcuts': 'shortcutsOverlay',
  'help:search': 'globalSearch',
  'conv:search': 'globalSearch',
  'conv:new': 'newConversation',
};

export function CommandPalette({ open, onOpenChange, navigate }: CommandPaletteProps) {
  const { t } = useI18n();
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [recent, setRecent] = React.useState<string[]>([]);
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

  // v4.17：无搜索词时把最近 5 条置顶，其余命令按原分组展示
  const recentCommands = React.useMemo(() => {
    if (query.trim()) return [];
    return recent
      .map((id) => commands.find((cmd) => cmd.id === id))
      .filter((cmd): cmd is Command => Boolean(cmd) && !cmd?.disabled);
  }, [query, recent, commands]);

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

  // 打开时重置状态并聚焦输入框
  React.useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setRecent(readRecentCommands());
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
      // 无搜索词时最近使用单独置顶，避免重复出现
      if (!query.trim() && recent.includes(cmd.id)) continue;
      const arr = map.get(cmd.group) ?? [];
      arr.push(cmd);
      map.set(cmd.group, arr);
    }
    return GROUP_ORDER.filter((g) => map.has(g)).map((g) => ({ group: g, items: map.get(g)! }));
  }, [filtered, query, recent]);

  // 扁平化用于键盘索引（最近使用在最前）
  const flat = React.useMemo(
    () => [...recentCommands, ...grouped.flatMap((g) => g.items)],
    [recentCommands, grouped],
  );

  const renderItem = (cmd: Command) => {
    const globalIndex = flat.indexOf(cmd);
    const active = globalIndex === activeIndex;
    const Icon = commandIconFor(cmd.id);
    const shortcutAction = COMMAND_SHORTCUT_ACTIONS[cmd.id];
    const shortcutHint = shortcutAction
      ? formatBindingHint(bindings[shortcutAction], isMac)
      : null;
    return (
      <button
        key={cmd.id}
        type="button"
        role="option"
        id={`command-option-${cmd.id}`}
        aria-selected={active}
        data-active={active}
        data-testid={`command-item-${cmd.id}`}
        disabled={cmd.disabled}
        onMouseEnter={() => setActiveIndex(globalIndex)}
        onClick={() => {
          if (!cmd.disabled) run(cmd);
        }}
        className={cn(
          'flex w-full items-center gap-3 px-4 py-2 text-left text-sm transition-colors',
          active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/50',
          cmd.disabled && 'cursor-not-allowed opacity-40',
        )}
      >
        {Icon ? <Icon className="h-4 w-4 shrink-0 text-muted-foreground" /> : null}
        <span className="flex-1 truncate">{cmd.label}</span>
        {cmd.description ? (
          <span className="truncate text-xs text-muted-foreground">{cmd.description}</span>
        ) : null}
        {shortcutHint ? (
          <kbd
            data-testid={`command-shortcut-${cmd.id}`}
            className="shrink-0 rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
          >
            {shortcutHint}
          </kbd>
        ) : null}
      </button>
    );
  };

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
          <div className="border-b px-4 py-3">
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t('commandPalette.placeholder')}
              aria-label={t('commandPalette.searchLabel')}
              role="combobox"
              aria-expanded="true"
              aria-haspopup="listbox"
              aria-autocomplete="list"
              aria-controls={LISTBOX_ID}
              aria-activedescendant={flat[activeIndex] ? `command-option-${flat[activeIndex].id}` : undefined}
              className="w-full rounded bg-transparent text-sm placeholder:text-muted-foreground"
              data-testid="command-input"
            />
          </div>

          <div ref={listRef} id={LISTBOX_ID} role="listbox" aria-label={t('commandPalette.listLabel')} className="max-h-80 overflow-y-auto py-2">
            {flat.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-muted-foreground">
                {t('commandPalette.empty', { query })}
              </div>
            ) : (
              <>
                {recentCommands.length > 0 ? (
                  <div className="mb-1" data-testid="command-recent">
                    <div className="px-4 py-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      {t('commandPalette.recent')}
                    </div>
                    {recentCommands.map(renderItem)}
                  </div>
                ) : null}
                {grouped.map(({ group, items }) => (
                  <div key={group} className="mb-1">
                    <div className="px-4 py-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      {t(GROUP_LABEL_KEYS[group])}
                    </div>
                    {items.map(renderItem)}
                  </div>
                ))}
              </>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
