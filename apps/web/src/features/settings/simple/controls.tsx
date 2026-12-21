'use client';

import * as React from 'react';
import type { AppSettings } from '@wbfm/shared/types';
import type { VoiceSettingsUpdateInput } from '@wbfm/shared/schemas';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useUpdateSettings } from '@/lib/hooks/provider';
import { useVoiceSettings } from '@/features/voice';

/** 普通模式统一保存封装：应用设置与语音设置各自落库，失败给 toast 不静默 */
export function useSimpleSave() {
  const { t } = useI18n();
  const toast = useToast();
  const updateSettings = useUpdateSettings();
  const voice = useVoiceSettings();

  const saveApp = React.useCallback(
    async (patch: Partial<AppSettings>) => {
      try {
        await updateSettings.mutateAsync(patch);
      } catch {
        toast.error(t('settingsSimple.saveFailed'));
      }
    },
    [updateSettings, toast, t],
  );

  const saveVoice = React.useCallback(
    async (patch: VoiceSettingsUpdateInput) => {
      try {
        await voice.update(patch);
      } catch {
        toast.error(t('settingsSimple.saveFailed'));
      }
    },
    [voice, toast, t],
  );

  return {
    saveApp,
    saveVoice,
    pending: updateSettings.isPending || voice.isUpdating,
    voiceSettings: voice.settings,
  };
}

interface SwitchRowProps {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  testId?: string;
  onChange: (next: boolean) => void;
}

export function SwitchRow({ label, hint, checked, disabled, testId, onChange }: SwitchRowProps) {
  return (
    <label
      className="flex cursor-pointer items-center justify-between gap-3 rounded-md border bg-ui-row px-3 py-2 text-xs"
      data-testid={testId}
    >
      <span className="min-w-0 space-y-0.5">
        <span className="block font-medium">{label}</span>
        {hint && <span className="block text-[11px] font-normal text-muted-foreground">{hint}</span>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 shrink-0 accent-primary"
      />
    </label>
  );
}
