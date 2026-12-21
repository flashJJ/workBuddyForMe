'use client';

import * as React from 'react';
import { AlertTriangle, Wrench } from 'lucide-react';
import type { CapabilityId } from '@wbfm/shared/capabilities';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { cn } from '@/lib/utils';
import {
  capabilityLabelKey,
  findEntry,
  fixLabelKey,
  reasonKey,
  statusLabelKey,
} from './readiness-utils';
import { useCapabilityActions, useCapabilityReadiness } from './use-capability-readiness';

interface Props {
  capabilityId: CapabilityId;
  children: React.ReactNode;
  /** 仅当能力处于 blocked（默认同时含 degraded）时才拦截 */
  blockOnDegraded?: boolean;
  className?: string;
}

/**
 * v7.14：能力就绪门（ReadyGate）。
 * ready/off 或查询未返回时直接渲染子内容；blocked/degraded 时展示人话原因 + 一键修复。
 */
export function ReadyGate({ capabilityId, children, blockOnDegraded = true, className }: Props) {
  const { t } = useI18n();
  const { data: readiness } = useCapabilityReadiness();
  const { repair, pending } = useCapabilityActions();
  const entry = findEntry(readiness, capabilityId);
  if (!entry) return <>{children}</>;
  const intercepted =
    entry.status === 'blocked' || (blockOnDegraded && entry.status === 'degraded');
  if (!intercepted) return <>{children}</>;
  const reason = reasonKey(entry);

  return (
    <div
      className={cn(
        'flex flex-col items-center gap-2 rounded-lg border border-dashed bg-ui-card p-6 text-center',
        className,
      )}
      data-testid={`ready-gate-${capabilityId}`}
    >
      <AlertTriangle className="h-5 w-5 text-amber-500" aria-hidden />
      <p className="text-sm font-medium">
        {t(capabilityLabelKey(capabilityId))} · {t(statusLabelKey(entry.status))}
      </p>
      {reason && (
        <p className="max-w-md text-xs text-muted-foreground" data-testid="ready-gate-reason">
          {t(reason, entry.reasonParams)}
        </p>
      )}
      {entry.fix && (
        <Button
          type="button"
          size="sm"
          disabled={pending}
          data-testid={`ready-gate-fix-${capabilityId}`}
          onClick={() => void repair(capabilityId, entry.fix!.action)}
        >
          <Wrench className="mr-1.5 h-3.5 w-3.5" />
          {t(fixLabelKey(entry.fix.action))}
        </Button>
      )}
    </div>
  );
}
