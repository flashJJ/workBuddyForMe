'use client';

import * as React from 'react';
import type { CharacterVoiceProfileInput, VoiceProfilesView } from '@wbfm/shared/schemas';
import { API } from '@/lib/api/endpoints';
import { apiGet, apiPut } from '@/lib/api/client';

function isVoiceProfilesView(value: unknown): value is VoiceProfilesView {
  if (!value || typeof value !== 'object') return false;
  const view = value as Partial<VoiceProfilesView>;
  return (
    Array.isArray(view.presets) &&
    typeof view.profiles === 'object' &&
    view.profiles !== null &&
    typeof view.appDefaults === 'object' &&
    view.appDefaults !== null
  );
}

/** v7.13：读取/保存角色声音卡（GET/PUT /api/voice/profiles） */
export function useCharacterVoiceProfiles() {
  const [view, setView] = React.useState<VoiceProfilesView | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<VoiceProfilesView>(API.voiceProfiles);
      if (!isVoiceProfilesView(data)) throw new Error('voice profiles response invalid');
      setView(data);
    } catch (err) {
      setError(err);
      setView(null);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  const save = React.useCallback(
    async (avatarModelId: string, profile: CharacterVoiceProfileInput | null) => {
      const next = await apiPut<VoiceProfilesView>(
        API.voiceProfiles,
        { avatarModelId, profile } as unknown as Record<string, unknown>,
      );
      if (!isVoiceProfilesView(next)) throw new Error('voice profiles response invalid');
      setView(next);
      setError(null);
      return next;
    },
    [],
  );

  return { view, loading, error, reload, save };
}
