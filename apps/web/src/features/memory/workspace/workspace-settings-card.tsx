'use client';

import * as React from 'react';
import { useToast } from '@/components/common/toast';
import { useSettings, useUpdateSettings } from '@/lib/hooks/provider';
import { useI18n } from '@/lib/i18n/use-i18n';

/** v5.3 工作区开关与信任分级设置；v5.4 增加四个可配限额 */
export function WorkspaceSettingsCard() {
  const { t } = useI18n();
  const toast = useToast();
  const { data: settings } = useSettings();
  const update = useUpdateSettings();
  const save = async (body: Record<string, boolean | number>) => {
    try {
      await update.mutateAsync(body);
    } catch {
      toast.error(t('memory.workspace.settingsSaveFailed'));
    }
  };
  if (!settings) return null;
  return (
    <div className="space-y-2 rounded-lg border bg-muted/20 p-3" data-testid="workspace-settings">
      <h3 className="text-sm font-medium">{t('memory.workspace.settingsTitle')}</h3>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={settings.memoryWorkspaceEnabled !== false}
          onChange={(event) =>
            void save({ memoryWorkspaceEnabled: event.target.checked })
          }
        />
        {t('memory.workspace.settingsEnabled')}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={settings.memoryWorkspaceDreamingEnabled !== false}
          onChange={(event) =>
            void save({ memoryWorkspaceDreamingEnabled: event.target.checked })
          }
        />
        {t('memory.workspace.settingsDreaming')}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={settings.memoryWorkspaceAutoApproveT1 !== false}
          onChange={(event) =>
            void save({ memoryWorkspaceAutoApproveT1: event.target.checked })
          }
        />
        {t('memory.workspace.settingsAutoApprove')}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <span>{t('memory.workspace.settingsReviewHours')}</span>
        <input
          type="number"
          min={0}
          max={168}
          className="h-7 w-20 rounded border bg-ui-control px-1"
          value={settings.memoryWorkspaceT1ReviewHours ?? 24}
          onChange={(event) => {
            const hours = Number.parseInt(event.target.value, 10);
            if (Number.isFinite(hours) && hours >= 0 && hours <= 168) {
              void save({ memoryWorkspaceT1ReviewHours: hours });
            }
          }}
        />
      </label>
      <LimitInput
        label={t('memory.workspace.settingsMaxFileKb')}
        value={Math.round((settings.memoryWorkspaceMaxFileBytes ?? 262144) / 1024)}
        min={4}
        max={1024}
        onCommit={(value) => void save({ memoryWorkspaceMaxFileBytes: value * 1024 })}
      />
      <LimitInput
        label={t('memory.workspace.settingsMaxTotalKb')}
        value={Math.round((settings.memoryWorkspaceMaxTotalBytes ?? 8_388_608) / 1024)}
        min={64}
        max={32768}
        step={64}
        onCommit={(value) => void save({ memoryWorkspaceMaxTotalBytes: value * 1024 })}
      />
      <LimitInput
        label={t('memory.workspace.settingsMaxFiles')}
        value={settings.memoryWorkspaceMaxFiles ?? 1000}
        min={20}
        max={5000}
        onCommit={(value) => void save({ memoryWorkspaceMaxFiles: value })}
      />
      <LimitInput
        label={t('memory.workspace.settingsRevisionRetention')}
        value={settings.memoryWorkspaceRevisionRetention ?? 200}
        min={10}
        max={1000}
        onCommit={(value) => void save({ memoryWorkspaceRevisionRetention: value })}
      />
    </div>
  );
}

/** 限额输入只在合法范围内提交，避免每次键入都写设置 */
function LimitInput({
  label,
  value,
  min,
  max,
  step = 1,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = React.useState(String(value));
  React.useEffect(() => setDraft(String(value)), [value]);
  return (
    <label className="flex items-center gap-2 text-xs">
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        className="h-7 w-24 rounded border bg-ui-control px-1"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const parsed = Number.parseInt(draft, 10);
          if (Number.isFinite(parsed) && parsed >= min && parsed <= max) onCommit(parsed);
          else setDraft(String(value));
        }}
      />
    </label>
  );
}
