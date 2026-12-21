'use client';

import * as React from 'react';
import { CheckCircle2, RefreshCw, Sparkles, Wrench } from 'lucide-react';
import type { CapabilityPackId } from '@wbfm/shared/capabilities';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  actionableEntries,
  capabilityLabelKey,
  fixLabelKey,
  openOnboardingWizard,
  packLabelKey,
  reasonKey,
  statusLabelKey,
} from './readiness-utils';
import { useCapabilityActions, useCapabilityReadiness } from './use-capability-readiness';

/**
 * v7.14：设置顶部“一键体检”卡。
 * 列出必需但未就绪的能力与一键修复；已应用的傻瓜包版本落后时给出可选升级（不静默改开关）。
 */
export function CapabilityHealthCard() {
  const { t } = useI18n();
  const { data: readiness, isLoading, refetch } = useCapabilityReadiness();
  const { applyPack, repair, pending } = useCapabilityActions();
  if (isLoading || !readiness) return null;
  const issues = actionableEntries(readiness);
  const upgrades = Array.isArray(readiness.pendingUpgrades) ? readiness.pendingUpgrades : [];

  return (
    <section
      className="space-y-3 rounded-lg border bg-ui-card p-4"
      data-testid="capability-health-card"
      aria-label={t('capabilityCenter.ui.healthTitle')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">{t('capabilityCenter.ui.healthTitle')}</span>
          <span className="text-xs text-muted-foreground" data-testid="capability-health-summary">
            {issues.length === 0
              ? t('capabilityCenter.ui.healthOk')
              : t('capabilityCenter.ui.healthIssues', { count: issues.length })}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void refetch()}
            data-testid="capability-health-refresh"
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            {t('capabilityCenter.ui.check')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={openOnboardingWizard}
            data-testid="capability-health-open-wizard"
          >
            <Sparkles className="mr-1.5 h-3.5 w-3.5" />
            {t('capabilityCenter.ui.openWizard')}
          </Button>
        </div>
      </div>

      {issues.length === 0 && upgrades.length === 0 && (
        <p className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {t('capabilityCenter.ui.healthOk')}
        </p>
      )}

      {issues.length > 0 && (
        <ul className="space-y-2" data-testid="capability-health-issues">
          {issues.map((entry) => {
            const reason = reasonKey(entry);
            return (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-ui-row px-3 py-2"
                data-testid={`capability-health-item-${entry.id}`}
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-medium">
                    {t(capabilityLabelKey(entry.id))}
                    <span className="ml-2 text-[11px] font-normal text-muted-foreground">
                      {t(statusLabelKey(entry.status))}
                    </span>
                  </p>
                  {reason && (
                    <p className="text-xs text-muted-foreground">
                      {t(reason, entry.reasonParams)}
                    </p>
                  )}
                </div>
                {entry.fix && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    data-testid={`capability-health-fix-${entry.id}`}
                    onClick={() => void repair(entry.id, entry.fix!.action)}
                  >
                    <Wrench className="mr-1.5 h-3.5 w-3.5" />
                    {t(fixLabelKey(entry.fix.action))}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {upgrades.map((upgrade: { packId: CapabilityPackId; fromVersion: number; toVersion: number }) => (
        <div
          key={upgrade.packId}
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2"
          data-testid={`capability-pack-upgrade-${upgrade.packId}`}
        >
          <div className="space-y-0.5">
            <p className="text-xs font-medium">
              {t('capabilityCenter.ui.upgradeTitle')} · {t(packLabelKey(upgrade.packId))}
            </p>
            <p className="text-xs text-muted-foreground">
              {t('capabilityCenter.ui.upgradeBody', {
                from: upgrade.fromVersion,
                to: upgrade.toVersion,
              })}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={pending}
            data-testid={`capability-pack-upgrade-apply-${upgrade.packId}`}
            onClick={() => void applyPack({ packId: upgrade.packId })}
          >
            {t('capabilityCenter.ui.upgradeApply')}
          </Button>
        </div>
      ))}
    </section>
  );
}
