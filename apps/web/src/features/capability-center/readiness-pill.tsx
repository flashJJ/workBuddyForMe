'use client';

import * as React from 'react';
import { ChevronDown, ChevronUp, Sparkles, Wrench, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  actionableEntries,
  capabilityLabelKey,
  fixLabelKey,
  openOnboardingWizard,
  reasonKey,
  statusLabelKey,
} from './readiness-utils';
import { useCapabilityActions, useCapabilityReadiness } from './use-capability-readiness';

/**
 * v7.14：主界面常驻“还差一步”胶囊（跳过首启/未就绪时的兜底入口）。
 * 没有必需待办时不渲染；展开后列出原因 + 一键修复，也可回到傻瓜包向导。
 */
export function ReadinessPill() {
  const { t } = useI18n();
  const { data: readiness } = useCapabilityReadiness();
  const { repair, pending } = useCapabilityActions();
  const [open, setOpen] = React.useState(false);
  const issues = actionableEntries(readiness);
  if (issues.length === 0) return null;

  return (
    <div
      className="fixed bottom-24 right-4 z-40 flex max-w-sm flex-col items-end gap-2"
      data-testid="readiness-pill"
    >
      {open && (
        <div
          className="w-full space-y-2 rounded-lg border bg-ui-card p-3 shadow-lg"
          data-testid="readiness-pill-panel"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold">{t('capabilityCenter.ui.pendingTitle')}</p>
            <button
              type="button"
              aria-label={t('common.actions.close')}
              className="rounded p-1 text-muted-foreground hover:bg-accent"
              onClick={() => setOpen(false)}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <ul className="space-y-2">
            {issues.map((entry) => {
              const reason = reasonKey(entry);
              return (
                <li
                  key={entry.id}
                  className="space-y-1 rounded-md border bg-ui-row p-2"
                  data-testid={`readiness-pill-item-${entry.id}`}
                >
                  <p className="text-xs font-medium">
                    {t(capabilityLabelKey(entry.id))} · {t(statusLabelKey(entry.status))}
                  </p>
                  {reason && <p className="text-[11px] text-muted-foreground">{t(reason, entry.reasonParams)}</p>}
                  {entry.fix && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      data-testid={`readiness-pill-fix-${entry.id}`}
                      onClick={() => void repair(entry.id, entry.fix!.action)}
                    >
                      <Wrench className="mr-1.5 h-3 w-3" />
                      {t(fixLabelKey(entry.fix.action))}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <Button
            type="button"
            size="sm"
            className="w-full"
            onClick={openOnboardingWizard}
            data-testid="readiness-pill-open-wizard"
          >
            <Sparkles className="mr-1.5 h-3.5 w-3.5" />
            {t('capabilityCenter.ui.openWizard')}
          </Button>
        </div>
      )}
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="shadow-md"
        data-testid="readiness-pill-toggle"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Sparkles className="mr-1.5 h-3.5 w-3.5" />
        {t('capabilityCenter.ui.pendingPill', { count: issues.length })}
        {open ? <ChevronDown className="ml-1.5 h-3.5 w-3.5" /> : <ChevronUp className="ml-1.5 h-3.5 w-3.5" />}
      </Button>
    </div>
  );
}
