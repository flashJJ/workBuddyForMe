'use client';

import type { Assistant, MeetingMemorySettings } from '@wbfm/shared/types';
import { useI18n } from '@/lib/i18n/use-i18n';

export function MeetingMemorySettingsFields({
  value,
  onChange,
  assistants,
  readOnly = false,
  captureLocked = false,
}: {
  value: { readEnabled: boolean; captureEnabled: boolean; storyRecallEnabled?: boolean };
  onChange: (next: { readEnabled: boolean; captureEnabled: boolean; storyRecallEnabled: boolean }) => void;
  assistants?: Assistant[];
  readOnly?: boolean;
  captureLocked?: boolean;
}) {
  const { t } = useI18n();
  const disabledMembers = assistants?.filter((assistant) => !assistant.memoryEnabled) ?? [];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs" data-testid="meeting-memory-settings">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={value.readEnabled}
          disabled={readOnly}
          onChange={(event) => onChange({ ...value,
            readEnabled: event.target.checked,
            storyRecallEnabled: value.storyRecallEnabled ?? false,
          })}
          data-testid="meeting-memory-read"
        />
        {t('meeting.memory.read')}
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={value.captureEnabled}
          disabled={captureLocked}
          onChange={(event) => onChange({ ...value,
            captureEnabled: event.target.checked,
            storyRecallEnabled: value.storyRecallEnabled ?? false,
          })}
          data-testid="meeting-memory-capture"
        />
        {t('meeting.memory.capture')}
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={value.storyRecallEnabled ?? false}
          disabled={readOnly}
          onChange={(event) => onChange({ ...value,
            readEnabled: value.readEnabled,
            captureEnabled: value.captureEnabled,
            storyRecallEnabled: event.target.checked,
          })}
          data-testid="meeting-story-recall"
        />
        {t('meeting.memory.storyRecall')}
      </label>
      <span className="text-[11px] text-muted-foreground">{t('meeting.memory.captureHint')}</span>
      <span className="basis-full text-[11px] text-muted-foreground" data-testid="meeting-story-recall-hint">
        {t('meeting.memory.storyRecallHint')}
      </span>
      {disabledMembers.length > 0 && (
        <span className="text-[11px] text-amber-600" data-testid="meeting-memory-disabled-members">
          {t('meeting.memory.disabledMembers', {
            names: disabledMembers.map((assistant) => assistant.name).join('、'),
          })}
        </span>
      )}
      <p className="basis-full text-[11px] text-muted-foreground">{t('meeting.memory.revokeHint')}</p>
      <p className="sr-only">{t('meeting.memory.readHint')}</p>
    </div>
  );
}

export function MeetingMemorySettingsBar({
  settings,
  onSave,
  busy,
}: {
  settings: MeetingMemorySettings;
  onSave: (patch: Partial<MeetingMemorySettings>) => void;
  busy: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-ui-card px-3 py-2">
      <MeetingMemorySettingsFields
        value={settings}
        onChange={(next) => onSave(next)}
      />
      {busy && <span className="text-[11px] text-muted-foreground">…</span>}
    </div>
  );
}
