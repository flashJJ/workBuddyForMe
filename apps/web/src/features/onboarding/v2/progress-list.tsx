'use client';

import { CheckCircle2, Circle, Loader2, XCircle } from 'lucide-react';
import type { MessageKey } from '@wbfm/shared/i18n';
import { useI18n } from '@/lib/i18n/use-i18n';
import { cn } from '@/lib/utils';
import type { SetupStep, SetupStepId } from './use-package-setup';

const STEP_LABEL_KEY: Record<SetupStepId, MessageKey> = {
  connect: 'onboarding.v2.steps.connect',
  defaults: 'onboarding.v2.steps.defaults',
  voice: 'onboarding.v2.steps.voice',
  companion: 'onboarding.v2.steps.companion',
};

/** v7.14 首启自动任务进度清单（每步状态 + 失败原因） */
export function SetupProgressList({ steps }: { steps: SetupStep[] }) {
  const { t } = useI18n();
  return (
    <ol className="space-y-1.5" data-testid="ob2-progress">
      {steps.map((step) => (
        <li
          key={step.id}
          className={cn(
            'flex items-start gap-2 rounded-md border px-3 py-2 text-xs',
            step.status === 'failed' && 'border-destructive/40 bg-destructive/5',
          )}
          data-testid={`ob2-step-${step.id}`}
          data-status={step.status}
        >
          {step.status === 'running' ? (
            <Loader2 className="mt-0.5 h-3.5 w-3.5 animate-spin text-primary" />
          ) : step.status === 'done' ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 text-emerald-500" />
          ) : step.status === 'failed' ? (
            <XCircle className="mt-0.5 h-3.5 w-3.5 text-destructive" />
          ) : (
            <Circle className="mt-0.5 h-3.5 w-3.5 text-muted-foreground" />
          )}
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-medium">{t(STEP_LABEL_KEY[step.id])}</p>
            {step.detail ? (
              <p
                className={cn(
                  'text-muted-foreground',
                  step.status === 'failed' && 'text-destructive',
                )}
                role={step.status === 'failed' ? 'alert' : undefined}
              >
                {step.detail}
              </p>
            ) : (
              <p className="text-muted-foreground">
                {t(step.status === 'running' ? 'onboarding.v2.stepRunning' : 'onboarding.v2.stepPending')}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
