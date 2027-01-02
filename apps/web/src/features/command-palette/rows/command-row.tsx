'use client';

import type { Command } from '@wbfm/shared/command';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/use-i18n';
import { MAX_PINNED_COMMANDS } from '../recent-commands';
import { commandIconFor } from '../use-commands';

/** 命令面板单行（2027-01-02 拆出）：主按钮可执行命令，右侧独立星标固定/取消固定（不触发执行） */
export function CommandRow({
  cmd,
  active,
  pinned,
  pinLimitBlocked,
  shortcutHint,
  onActivate,
  onRun,
  onTogglePin,
}: {
  cmd: Command;
  active: boolean;
  pinned: boolean;
  pinLimitBlocked: boolean;
  shortcutHint: string | null;
  onActivate: () => void;
  onRun: () => void;
  onTogglePin: (id: string) => void;
}) {
  const { t } = useI18n();
  const Icon = commandIconFor(cmd.id);
  const pinLabel = t(pinned ? 'commandPalette.unpin' : 'commandPalette.pin', {
    label: cmd.label,
  });
  return (
    <div className="relative">
      <button
        type="button"
        role="option"
        id={`command-option-${cmd.id}`}
        aria-selected={active}
        data-active={active}
        data-testid={`command-item-${cmd.id}`}
        disabled={cmd.disabled}
        onMouseEnter={onActivate}
        onClick={onRun}
        className={cn(
          'flex w-full items-center gap-3 px-4 py-2 pr-10 text-left text-sm transition-colors',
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
      <button
        type="button"
        data-testid={`command-pin-${cmd.id}`}
        aria-label={pinLabel}
        aria-pressed={pinned}
        aria-disabled={pinLimitBlocked || undefined}
        title={pinLimitBlocked ? t('commandPalette.pinLimit', { count: MAX_PINNED_COMMANDS }) : pinLabel}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onTogglePin(cmd.id)}
        className={cn(
          'absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 transition-colors',
          pinned
            ? 'text-primary hover:bg-muted'
            : 'text-muted-foreground/60 hover:bg-muted hover:text-foreground',
          pinLimitBlocked && 'opacity-40',
        )}
      >
        <Star className={cn('h-3.5 w-3.5', pinned && 'fill-current')} aria-hidden="true" />
      </button>
    </div>
  );
}
