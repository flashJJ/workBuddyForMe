'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/common/toast';
import { useUpdateSettings } from '@/lib/hooks/provider';
import { useVoiceSettings } from '@/features/voice';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { SelfOverviewSettings } from './use-self';

interface Props {
  settings: SelfOverviewSettings;
}

/** 开关与频率：四个开关 + 主动发起额度/间隔（写回 settings，跨窗口广播） */
export function SelfSwitches({ settings }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  // 主动搭话是语音域的开关：这里只读，用于提示「需要先开启主动搭话」
  const { settings: voiceSettings } = useVoiceSettings();
  const proactiveEnabled = voiceSettings?.proactiveEnabled === true;
  const update = useUpdateSettings();
  // 概览里的 settings 是快照：保存成功后自行乐观更新，避免开关被旧值复位
  const [flags, setFlags] = React.useState({
    selfMemoryEnabled: settings.selfMemoryEnabled,
    selfReflectEnabled: settings.selfReflectEnabled,
    selfIdleExpressionEnabled: settings.selfIdleExpressionEnabled,
    selfInitiativeEnabled: settings.selfInitiativeEnabled,
  });
  const [dailyLimit, setDailyLimit] = React.useState(settings.selfInitiativeDailyLimit);
  const [minGap, setMinGap] = React.useState(settings.selfInitiativeMinGapMinutes);

  React.useEffect(() => setDailyLimit(settings.selfInitiativeDailyLimit), [
    settings.selfInitiativeDailyLimit,
  ]);
  React.useEffect(() => setMinGap(settings.selfInitiativeMinGapMinutes), [
    settings.selfInitiativeMinGapMinutes,
  ]);
  React.useEffect(() => {
    setFlags({
      selfMemoryEnabled: settings.selfMemoryEnabled,
      selfReflectEnabled: settings.selfReflectEnabled,
      selfIdleExpressionEnabled: settings.selfIdleExpressionEnabled,
      selfInitiativeEnabled: settings.selfInitiativeEnabled,
    });
  }, [settings]);

  const patch = async (body: Parameters<typeof update.mutateAsync>[0]) => {
    try {
      await update.mutateAsync(body);
      toast.success(t('self.switches.saved'));
    } catch {
      toast.error(t('self.switches.saveFailed'));
    }
  };

  type ToggleKey =
    | 'selfMemoryEnabled'
    | 'selfReflectEnabled'
    | 'selfIdleExpressionEnabled'
    | 'selfInitiativeEnabled';

  const toggle = async (key: ToggleKey, value: boolean) => {
    const previous = flags;
    setFlags((current) => ({ ...current, [key]: value }));
    try {
      await update.mutateAsync(
        key === 'selfMemoryEnabled'
          ? { selfMemoryEnabled: value }
          : key === 'selfReflectEnabled'
            ? { selfReflectEnabled: value }
            : key === 'selfIdleExpressionEnabled'
              ? { selfIdleExpressionEnabled: value }
              : { selfInitiativeEnabled: value },
      );
      toast.success(t('self.switches.saved'));
    } catch {
      setFlags(previous);
      toast.error(t('self.switches.saveFailed'));
    }
  };

  const toggles = [
    {
      key: 'memory',
      checked: flags.selfMemoryEnabled,
      label: t('self.switches.memory'),
      hint: t('self.switches.memoryHint'),
      testId: 'self-toggle-memory',
      apply: (value: boolean) => void toggle('selfMemoryEnabled', value),
    },
    {
      key: 'reflect',
      checked: flags.selfReflectEnabled,
      label: t('self.switches.reflect'),
      hint: t('self.switches.reflectHint'),
      testId: 'self-toggle-reflect',
      apply: (value: boolean) => void toggle('selfReflectEnabled', value),
    },
    {
      key: 'idle',
      checked: flags.selfIdleExpressionEnabled,
      label: t('self.switches.idle'),
      hint: t('self.switches.idleHint'),
      testId: 'self-toggle-idle',
      apply: (value: boolean) => void toggle('selfIdleExpressionEnabled', value),
    },
    {
      key: 'initiative',
      checked: flags.selfInitiativeEnabled,
      label: t('self.switches.initiative'),
      hint: t('self.switches.initiativeHint'),
      testId: 'self-toggle-initiative',
      apply: (value: boolean) => void toggle('selfInitiativeEnabled', value),
    },
  ] as const;

  return (
    <div className="space-y-3 rounded-lg border bg-ui-control/40 p-3" data-testid="self-switches">
      <p className="text-sm font-medium">{t('self.switches.title')}</p>
      {toggles.map((item) => (
        <label key={item.key} className="flex cursor-pointer items-start justify-between gap-3">
          <span>
            <span className="block text-sm font-medium">{item.label}</span>
            <span className="block text-xs text-muted-foreground">{item.hint}</span>
          </span>
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 shrink-0"
            data-testid={item.testId}
            checked={item.checked}
            disabled={update.isPending}
            onChange={(event) => item.apply(event.target.checked)}
          />
        </label>
      ))}
      {!proactiveEnabled && settings.selfInitiativeEnabled && (
        <p className="text-xs text-amber-600" data-testid="self-proactive-off">
          {t('self.switches.proactiveOff')}
        </p>
      )}
      {!flags.selfMemoryEnabled && flags.selfInitiativeEnabled && (
        <p className="text-xs text-amber-600" data-testid="self-memory-off">
          {t('self.switches.memoryOff')}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">
            {t('self.switches.dailyLimit')}
          </span>
          <input
            type="number"
            min={1}
            max={80}
            value={dailyLimit}
            data-testid="self-initiative-limit"
            className="w-full rounded-lg border bg-ui-control px-2 py-1.5 text-sm"
            onChange={(event) => setDailyLimit(Number(event.target.value))}
            onBlur={() => {
              const next = Math.min(80, Math.max(1, Math.round(dailyLimit) || 15));
              setDailyLimit(next);
              if (next !== settings.selfInitiativeDailyLimit) {
                void patch({ selfInitiativeDailyLimit: next });
              }
            }}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">{t('self.switches.minGap')}</span>
          <input
            type="number"
            min={30}
            max={1440}
            step={30}
            value={minGap}
            data-testid="self-initiative-gap"
            className="w-full rounded-lg border bg-ui-control px-2 py-1.5 text-sm"
            onChange={(event) => setMinGap(Number(event.target.value))}
            onBlur={() => {
              const next = Math.min(1440, Math.max(30, Math.round(minGap) || 180));
              setMinGap(next);
              if (next !== settings.selfInitiativeMinGapMinutes) {
                void patch({ selfInitiativeMinGapMinutes: next });
              }
            }}
          />
        </label>
      </div>
      {update.isPending && <p className="text-xs text-muted-foreground">{t('settings.saving')}</p>}
      {update.isError && (
        <Button type="button" variant="ghost" size="sm" onClick={() => update.reset()}>
          {t('self.switches.saveFailed')}
        </Button>
      )}
    </div>
  );
}
