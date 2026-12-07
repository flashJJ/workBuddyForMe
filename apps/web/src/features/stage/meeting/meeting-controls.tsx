'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { StageCastMember } from '@wbfm/shared/schemas';

export const MEETING_BTN =
  'rounded border border-white/15 bg-black/45 px-2 py-1 text-[11px] text-white/85 hover:bg-white/10 disabled:opacity-40';

interface ControlsProps {
  active: boolean;
  mode: 'manual' | 'all' | 'auto' | null;
  cast: StageCastMember[];
  sound: boolean;
  busy: boolean;
  sending: boolean;
  speaking: boolean;
  stopping: boolean;
  ending: boolean;
  calibrationNeeded?: boolean;
  loadError?: boolean;
  meetingId: string;
  onInsertMention: (name: string) => void;
  onMode: (mode: 'manual' | 'all' | 'auto') => void;
  onToggleSound: () => void;
  onStop: () => void;
  onFinish: () => void;
}

export function MeetingControls(props: ControlsProps) {
  const { t } = useI18n();
  return (
    <div className="space-y-1">
      {(props.loadError || props.calibrationNeeded) && (
        <div
          className="rounded-lg border border-amber-400/30 bg-black/70 px-2 py-1 text-[11px] text-amber-200"
          data-testid="meeting-calibration-notice"
          role="status"
        >
          {t(props.loadError ? 'stage.meeting.loadError' : 'stage.meeting.calibrating')}
        </div>
      )}
    <div className="meeting-controls flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-black/60 p-2 backdrop-blur-md">
      <select
        aria-label={t('meeting.room.members')}
        className="h-7 rounded bg-black/60 px-1 text-[11px] text-white"
        value=""
        onChange={(event) => event.target.value && props.onInsertMention(event.target.value)}
      >
        <option value="">{t('stage.meeting.mention')}</option>
        {props.cast.map((member) => (
          <option key={member.slot} value={member.displayName}>@{member.displayName}</option>
        ))}
      </select>
      {(['manual', 'all', 'auto'] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          className={MEETING_BTN}
          data-active={props.mode === mode}
          disabled={!props.active}
          onClick={() => props.onMode(mode)}
        >
          {t(`meeting.mode.${mode}` as never) as string}
        </button>
      ))}
      <button type="button" className={MEETING_BTN} onClick={props.onToggleSound} data-testid="meeting-sound">
        {props.sound ? t('stage.meeting.soundOn') : t('stage.meeting.soundOff')}
      </button>
      <button
        type="button"
        className={MEETING_BTN}
        disabled={!props.active || props.stopping || (!props.busy && !props.sending && !props.speaking)}
        onClick={props.onStop}
        data-testid="meeting-stop-turn"
      >
        {props.stopping ? t('stage.meeting.stopping') : t('stage.meeting.stopTurn')}
      </button>
      {props.active ? (
        <button type="button" className={MEETING_BTN} disabled={props.ending || Boolean(props.sending)} onClick={props.onFinish}>
          {t('meeting.room.finish')}
        </button>
      ) : (
        <a className={MEETING_BTN} href={`/meetings/${props.meetingId}`} data-testid="meeting-conclusion-link">
          {t('stage.meeting.backToRoom')}
        </a>
      )}
    </div>
    </div>
  );
}

interface ComposerProps {
  draft: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
}

export function MeetingComposer({ draft, onChange, onSubmit }: ComposerProps) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/65 p-2">
      <input
        className="min-w-0 flex-1 rounded border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none"
        value={draft}
        maxLength={2000}
        placeholder={t('meeting.room.inputPlaceholder')}
        aria-label="meeting-stage-input"
        data-testid="meeting-stage-input"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            onSubmit();
          }
        }}
      />
      <button type="button" className={MEETING_BTN} onClick={onSubmit} data-testid="meeting-stage-send">
        {t('meeting.room.send')}
      </button>
    </div>
  );
}
