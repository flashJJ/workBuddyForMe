'use client';

import { useI18n } from '@/lib/i18n/use-i18n';

const KEYS = {
  connecting: 'meeting.room.streamConnecting',
  live: 'meeting.room.streamLive',
  retrying: 'meeting.room.streamRetrying',
  offline: 'meeting.room.streamOffline',
} as const;

export function MeetingStreamStatus({ state }: {
  state: 'connecting' | 'live' | 'retrying' | 'offline';
}) {
  const { t } = useI18n();
  const tone = state === 'live' ? 'text-muted-foreground' : 'text-amber-600';
  return (
    <span
      className={`rounded-full px-1.5 text-[10px] ${tone}`}
      data-testid="meeting-stream-status"
      data-state={state}
      role="status"
      title={t(KEYS[state])}
    >
      {t(KEYS[state])}
    </span>
  );
}
