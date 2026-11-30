'use client';

import * as React from 'react';
import {
  PET_SCRIPT_PLAYBACK_LIMITS,
  type PetScriptPlaybackSummary,
} from '@wbfm/shared/schemas';
import { useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api/client';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';

const PLAYBACK_QUERY_KEY = ['pet-script-playback'] as const;
const PER_DAY_OPTIONS = Array.from(
  { length: PET_SCRIPT_PLAYBACK_LIMITS.maxPerDay - PET_SCRIPT_PLAYBACK_LIMITS.minPerDay + 1 },
  (_, index) => PET_SCRIPT_PLAYBACK_LIMITS.minPerDay + index,
);
const IDLE_OPTIONS = [5, 10, 15, 20, 30, 60, 120];

const SELECT =
  'h-8 rounded-md border border-input bg-ui-control px-2 text-sm text-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50';

/** v6.0 M5：主动播放预算（从 ScriptSchedulePanel 拆出，守行数门禁） */
export function ScriptPlaybackPanel() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const query = useVisibleQuery({
    queryKey: PLAYBACK_QUERY_KEY,
    queryFn: () => apiGet<PetScriptPlaybackSummary>('/api/pet/script/playback'),
    staleTime: 60_000,
  });
  const [override, setOverride] = React.useState<{ perDay?: number; idleMinutes?: number }>({});
  const [saving, setSaving] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const playback = query.data ?? null;
  const perDay = override.perDay ?? playback?.perDay ?? PET_SCRIPT_PLAYBACK_LIMITS.defaultPerDay;
  const idle = override.idleMinutes ?? playback?.idleMinutes ?? PET_SCRIPT_PLAYBACK_LIMITS.defaultIdleMinutes;

  const save = async (patch: { perDay?: number; idleMinutes?: number }) => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    setOverride(patch);
    try {
      const result = await apiPost<PetScriptPlaybackSummary>('/api/pet/script/playback', patch);
      queryClient.setQueryData<PetScriptPlaybackSummary>(PLAYBACK_QUERY_KEY, result);
      setOverride({});
    } catch {
      setOverride({});
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2 border-t pt-3" data-testid="script-playback-panel">
      <div>
        <p className="text-sm font-medium">{t('settings.script.playbackTitle')}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t('settings.script.playbackHint')}</p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="playback-per-day" className="text-sm">
          {t('settings.script.playbackPerDay')}
        </label>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <select
            id="playback-per-day"
            value={perDay}
            disabled={saving}
            onChange={(event) => void save({ perDay: Number(event.target.value) })}
            data-testid="playback-per-day"
            className={SELECT}
          >
            {PER_DAY_OPTIONS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          {t('settings.script.playbackPerDayUnit')}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="playback-idle" className="text-sm">
          {t('settings.script.playbackIdle')}
        </label>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <select
            id="playback-idle"
            value={idle}
            disabled={saving}
            onChange={(event) => void save({ idleMinutes: Number(event.target.value) })}
            data-testid="playback-idle"
            className={SELECT}
          >
            {IDLE_OPTIONS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          {t('settings.script.playbackIdleUnit')}
        </span>
      </div>
      {playback && (
        <p className="text-xs text-muted-foreground">
          {t('settings.script.playbackToday', {
            plays: playback.playsToday,
            limit: playback.perDay,
          })}
        </p>
      )}
      {failed && <p className="text-xs text-destructive">{t('settings.script.saveFailed')}</p>}
    </div>
  );
}
