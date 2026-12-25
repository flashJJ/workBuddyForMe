'use client';

import { useI18n } from '@/lib/i18n/use-i18n';
import type { StageMode, StageRunStatus } from '../stage-runtime/use-stage-controller';

/** v1.9/v6.0：run 与 meeting 的只读状态角标（从 stage-root 拆出，守行数门禁） */
export function StageStatusBadges(props: {
  mode: StageMode;
  runStatus: StageRunStatus | null;
  meeting: { status: string; mode: string | null; autoRounds: number } | null;
}) {
  const { t } = useI18n();
  if (props.mode === 'run' && props.runStatus) {
    return (
      <div
        className="pointer-events-none absolute right-3 top-3 z-40 rounded bg-black/45 px-2 py-0.5 text-[11px] text-white/80"
        data-testid="stage-run-status"
        data-state={props.runStatus}
      >
        {props.runStatus === 'connecting' ? t('stage.run.reconnecting') : props.runStatus}
      </div>
    );
  }
  if (props.mode !== 'meeting' || !props.meeting) return null;
  const meeting = props.meeting;
  return (
    <div
      className="pointer-events-none absolute right-3 top-3 z-40 rounded bg-black/45 px-2 py-0.5 text-[11px] text-white/80"
      data-testid="stage-meeting-status"
      data-state={meeting.status}
    >
      {meeting.status === 'connecting'
        ? t('stage.run.reconnecting')
        : meeting.status === 'active'
          ? t('meeting.room.statusActive')
          : meeting.status === 'finished'
            ? t('meeting.room.statusFinished')
            : t('meeting.room.statusAborted')}
      {meeting.mode === 'auto' && meeting.status === 'active'
        ? ` · ${t('meeting.room.autoRound', { used: meeting.autoRounds, max: 8 })}`
        : ''}
    </div>
  );
}
