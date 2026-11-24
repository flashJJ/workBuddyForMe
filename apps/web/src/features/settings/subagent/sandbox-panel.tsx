'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SandboxMode, SandboxSettings, SettingsUpdateInput } from '@wbfm/shared/schemas';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { QUERY_KEYS } from '@/lib/api/endpoints';
import { useUpdateSettings } from '@/lib/hooks/provider';
import { useSandboxStatus } from './use-subagent-runs';

/**
 * v5.2 M5：工具沙箱策略与健康状态。
 * 策略写 settings.sandboxSettings；状态来自 /api/sandbox/status 轮询。
 */
export function SandboxPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const status = useSandboxStatus();
  const update = useUpdateSettings();
  const [draft, setDraft] = React.useState<SandboxSettings | null>(null);

  React.useEffect(() => {
    if (status.data?.settings) setDraft(status.data.settings);
  }, [status.data?.settings]);

  const current = draft ?? status.data?.settings ?? null;
  const save = async () => {
    if (!current) return;
    try {
      await update.mutateAsync({ sandboxSettings: current } as SettingsUpdateInput);
      await qc.invalidateQueries({ queryKey: ['sandbox-status'] });
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.subagentProviders });
      toast.success(t('subagent.sandboxSaved'));
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'subagent.saveError', withDetail: true }));
    }
  };

  const sandboxStatus = status.data?.status;
  return (
    <div className="space-y-3 border-t pt-3" data-testid="sandbox-panel">
      <div>
        <h4 className="text-sm font-medium">{t('subagent.sandboxTitle')}</h4>
        <p className="mt-1 text-xs text-muted-foreground">{t('subagent.sandboxDescription')}</p>
      </div>

      {!current ? (
        <p className="text-xs text-muted-foreground">{t('subagent.sandboxLoading')}</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="font-medium">{t('subagent.sandboxMode')}</span>
              <select
                className="h-9 w-full rounded-md border bg-ui-control px-2 text-sm"
                value={current.mode}
                onChange={(event) =>
                  setDraft({ ...current, mode: event.target.value as SandboxMode })
                }
              >
                <option value="sandbox">{t('subagent.sandboxModeSandbox')}</option>
                <option value="app_layer">{t('subagent.sandboxModeAppLayer')}</option>
                <option value="off">{t('subagent.sandboxModeOff')}</option>
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">{t('subagent.sandboxIdle')}</span>
              <input
                type="number"
                min={1}
                max={60}
                className="h-9 w-full rounded-md border bg-ui-control px-2 text-sm"
                value={Math.round(current.hostIdleMs / 60_000)}
                onChange={(event) =>
                  setDraft({
                    ...current,
                    hostIdleMs: Math.max(1, Number(event.target.value) || 1) * 60_000,
                  })
                }
              />
            </label>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-input"
              checked={current.network}
              onChange={(event) => setDraft({ ...current, network: event.target.checked })}
            />
            {t('subagent.sandboxNetwork')}
          </label>
          {current.mode === 'off' && (
            <p className="text-xs text-destructive">{t('subagent.sandboxOffHint')}</p>
          )}
          <Button size="sm" variant="outline" onClick={() => void save()}>
            {t('subagent.sandboxSave')}
          </Button>
        </>
      )}

      {sandboxStatus && (
        <dl className="grid gap-1 rounded-md border bg-ui-control/40 p-3 text-xs sm:grid-cols-2">
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">{t('subagent.sandboxEffective')}</dt>
            <dd data-testid="sandbox-effective">{sandboxStatus.mode}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">{t('subagent.sandboxState')}</dt>
            <dd>{sandboxStatus.state}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">{t('subagent.sandboxRestarts')}</dt>
            <dd>{sandboxStatus.restarts}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">{t('subagent.sandboxLastTask')}</dt>
            <dd>{sandboxStatus.lastTaskAt ?? '—'}</dd>
          </div>
          <div className="col-span-full flex justify-between gap-2">
            <dt className="text-muted-foreground">{t('subagent.sandboxReason')}</dt>
            <dd className="text-right">{sandboxStatus.degradedReason ?? '—'}</dd>
          </div>
          {sandboxStatus.lastError && (
            <div className="col-span-full flex justify-between gap-2">
              <dt className="text-muted-foreground">{t('subagent.sandboxLastError')}</dt>
              <dd className="max-w-[70%] truncate text-right text-destructive" title={sandboxStatus.lastError}>
                {sandboxStatus.lastError}
              </dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}
