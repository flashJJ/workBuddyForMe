'use client';

import { useI18n } from '@/lib/i18n/use-i18n';

/** 非运行终态的轻量解释；不自动重发，也不暴露内部请求/堆栈。 */
export function MeetingTurnInterruptedNotice() {
  const { t } = useI18n();
  return (
    <p
      className="rounded border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-300"
      data-testid="meeting-turn-interrupted"
      role="status"
    >
      {t('meeting.room.turnInterrupted')}
    </p>
  );
}
