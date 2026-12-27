'use client';

import { Bot } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

export interface OpsModeEntryProps {
  variant: 'expanded' | 'collapsed';
  disabled?: boolean;
  opening?: boolean;
  onClick?: () => void;
}

/** v7.59：页面版桌宠指挥模式入口（打开或复用 kind=ops 指挥会话） */
export function OpsModeEntry({ variant, disabled, opening = false, onClick }: OpsModeEntryProps) {
  const { t } = useI18n();
  const label = opening ? t('opsMode.opening') : t('opsMode.entry');
  if (variant === 'collapsed') {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        aria-label={label}
        title={label}
        data-testid="ops-mode-open"
        onClick={onClick}
        disabled={disabled || opening}
      >
        <Bot className="h-4 w-4" />
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="w-full justify-start gap-2"
      title={t('opsMode.entry')}
      data-testid="ops-mode-open"
      onClick={onClick}
      disabled={disabled || opening}
    >
      <Bot className="h-4 w-4" />
      <span className="truncate">{label}</span>
      <span className="ml-auto rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
        {t('opsMode.badge')}
      </span>
    </Button>
  );
}
