'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  active: boolean;
  onStop?: () => void;
}

/**
 * v7.67 M1：观察中轻指示（不抢焦点、不拦截鼠标）。
 * 根容器 pointer-events-none，仅「停下」按钮可点击；不自动聚焦。
 */
export function PetObservationIndicator({ active, onStop }: Props) {
  const { t } = useI18n();
  if (!active) return null;
  return (
    <div
      className="pointer-events-none absolute left-1/2 top-2 z-40 -translate-x-1/2 select-none"
      data-testid="pet-observation-indicator"
      aria-live="polite"
    >
      <div className="flex items-center gap-2 rounded-full border border-border bg-background/90 px-2.5 py-1 text-xs text-foreground shadow-1 backdrop-blur-sm">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true" />
        <span>{t('voiceObservation.observingIndicator')}</span>
        {onStop && (
          <button
            type="button"
            tabIndex={-1}
            data-testid="pet-observation-stop"
            onClick={onStop}
            className="pointer-events-auto rounded-full border border-input px-2 py-0.5 text-[11px] text-foreground transition-colors duration-fast hover:bg-accent focus-visible:outline-none"
          >
            {t('voiceObservation.stopLabel')}
          </button>
        )}
      </div>
    </div>
  );
}
