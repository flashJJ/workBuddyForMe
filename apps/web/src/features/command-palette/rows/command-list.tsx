'use client';

import type { Command, CommandGroup } from '@wbfm/shared/command';
import type { ShortcutBindings } from '@/lib/shortcuts/shortcut-bindings';
import { commandShortcutHint } from '@/lib/shortcuts/command-shortcut-hints';
import { useI18n } from '@/lib/i18n/use-i18n';
import { CommandPinButton, CommandRow } from './command-row';
import { GROUP_LABEL_KEYS } from './command-groups';

export const COMMAND_LISTBOX_ID = 'command-palette-listbox';

export interface CommandGroupSection {
  group: CommandGroup;
  items: Command[];
}

/**
 * 命令列表（2027-01-02 拆出）：
 * 左侧 listbox 只包含分组标题与 option；右侧独立固定列（按钮不在 listbox 内，满足 ARIA 要求）。
 * 两列共用同一 sections 顺序与固定行高（标题 h-6、行 h-9），保证视觉逐行对齐；外层滚动容器同时滚动两列。
 */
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
}) {
  const { t } = useI18n();
  if (flat.length === 0) {
    return (
      <div className="px-4 py-6 text-center text-sm text-muted-foreground">
        {t('commandPalette.empty', { query })}
      </div>
    );
  }
  const sections = [
    {
      key: 'pinned',
      testId: 'command-pinned',
      label: t('commandPalette.pinned'),
      commands: pinnedCommands,
    },
    {
      key: 'recent',
      testId: 'command-recent',
      label: t('commandPalette.recent'),
      commands: recentCommands,
    },
    ...grouped.map(({ group, items }) => ({
      key: group,
      testId: undefined,
      label: t(GROUP_LABEL_KEYS[group]),
      commands: items,
    })),
  ].filter((section) => section.commands.length > 0);

  return (
    <div className="flex">
      <div
        id={COMMAND_LISTBOX_ID}
        role="listbox"
        aria-label={t('commandPalette.listLabel')}
        className="min-w-0 flex-1"
      >
        {sections.map((section) => (
          <div key={section.key} className="mb-1" data-testid={section.testId}>
            <div className="flex h-6 items-center px-4 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {section.label}
            </div>
            {section.commands.map((cmd) => (
              <CommandRow
                key={cmd.id}
                cmd={cmd}
                active={flat.indexOf(cmd) === activeIndex}
                shortcutHint={commandShortcutHint(cmd.id, bindings, isMac)}
                onActivate={() => onActivate(flat.indexOf(cmd))}
                onRun={() => onRun(cmd)}
              />
            ))}
          </div>
        ))}
      </div>
      <div
        className="w-10 shrink-0"
        role="group"
        aria-label={t('commandPalette.pinColumnLabel')}
        data-testid="command-pin-column"
      >
        {sections.map((section) => (
          <div key={section.key} className="mb-1">
            <div className="h-6" aria-hidden="true" />
            {section.commands.map((cmd) => {
              const isPinned = pinnedIds.has(cmd.id);
              return (
                <CommandPinButton
                  key={cmd.id}
                  cmd={cmd}
                  pinned={isPinned}
                  pinLimitBlocked={!isPinned && pinLimitReached}
                  onTogglePin={onTogglePin}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
