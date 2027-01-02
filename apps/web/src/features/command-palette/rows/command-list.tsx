'use client';

import type { Command, CommandGroup } from '@wbfm/shared/command';
import type { ShortcutBindings } from '@/lib/shortcuts/shortcut-bindings';
import { commandShortcutHint } from '@/lib/shortcuts/command-shortcut-hints';
import { useI18n } from '@/lib/i18n/use-i18n';
import { CommandRow } from './command-row';
import { GROUP_LABEL_KEYS } from './command-groups';

export interface CommandGroupSection {
  group: CommandGroup;
  items: Command[];
}

/** 命令列表内容（2027-01-02 拆出）：已固定 → 最近使用（带清空）→ 分组；空结果提示 */
export function CommandList({
  query,
  flat,
  pinnedCommands,
  recentCommands,
  grouped,
  pinnedIds,
  pinLimitReached,
  activeIndex,
  bindings,
  isMac,
  onActivate,
  onRun,
  onTogglePin,
  onClearRecent,
}: {
  query: string;
  flat: Command[];
  pinnedCommands: Command[];
  recentCommands: Command[];
  grouped: CommandGroupSection[];
  pinnedIds: ReadonlySet<string>;
  pinLimitReached: boolean;
  activeIndex: number;
  bindings: ShortcutBindings;
  isMac: boolean;
  onActivate: (index: number) => void;
  onRun: (cmd: Command) => void;
  onTogglePin: (id: string) => void;
  onClearRecent: () => void;
}) {
  const { t } = useI18n();
  const renderRow = (cmd: Command) => {
    const index = flat.indexOf(cmd);
    const isPinned = pinnedIds.has(cmd.id);
    return (
      <CommandRow
        key={cmd.id}
        cmd={cmd}
        active={index === activeIndex}
        pinned={isPinned}
        pinLimitBlocked={!isPinned && pinLimitReached}
        shortcutHint={commandShortcutHint(cmd.id, bindings, isMac)}
        onActivate={() => onActivate(index)}
        onRun={() => onRun(cmd)}
        onTogglePin={onTogglePin}
      />
    );
  };
  return (
    <>
      {flat.length === 0 ? (
        <div className="px-4 py-6 text-center text-sm text-muted-foreground">
          {t('commandPalette.empty', { query })}
        </div>
      ) : (
        <>
          {pinnedCommands.length > 0 ? (
            <div className="mb-1" data-testid="command-pinned">
              <div className="px-4 py-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {t('commandPalette.pinned')}
              </div>
              {pinnedCommands.map(renderRow)}
            </div>
          ) : null}
          {recentCommands.length > 0 ? (
            <div className="mb-1" data-testid="command-recent">
              <div className="flex items-center justify-between px-4 py-1">
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t('commandPalette.recent')}
                </span>
                <button
                  type="button"
                  data-testid="command-recent-clear"
                  aria-label={t('commandPalette.clearRecentAria')}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={onClearRecent}
                  className="text-[11px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
                >
                  {t('commandPalette.clearRecent')}
                </button>
              </div>
              {recentCommands.map(renderRow)}
            </div>
          ) : null}
          {grouped.map(({ group, items }) => (
            <div key={group} className="mb-1">
              <div className="px-4 py-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {t(GROUP_LABEL_KEYS[group])}
              </div>
              {items.map(renderRow)}
            </div>
          ))}
        </>
      )}
    </>
  );
}
