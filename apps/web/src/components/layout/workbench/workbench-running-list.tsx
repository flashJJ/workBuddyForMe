'use client';

import Link from 'next/link';
import type { WorkSignal } from '@wbfm/shared';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/use-i18n';

/**
 * 工作台展开态的「正在运行」列表（2027-01-02）：
 * 最多展示 3 条，需输入优先、最近更新在前（由 deriveWorkOverview 排序）；含标题、步骤、进度与深链。
 * 移动端窄侧栏隐藏（仅保留运行数徽标）。
 */
export function WorkbenchRunningList({ signals }: { signals: WorkSignal[] }) {
  const { t } = useI18n();
  return (
    <section
      className="hidden pb-1 md:block"
      aria-label={t('nav.runningNow')}
      data-testid="sidebar-running-list"
    >
      <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {t('nav.runningNow')}
      </p>
      <ul className="space-y-1">
        {signals.slice(0, 3).map((signal) => (
          <li key={signal.key}>
            <Link
              href={signal.deepLink}
              draggable={false}
              title={signal.stepLabel ? `${signal.title} · ${signal.stepLabel}` : signal.title}
              data-testid={`sidebar-running-item-${signal.source}-${signal.runId}`}
              className="block rounded-md border bg-ui-card px-2 py-1.5 text-xs transition-colors hover:bg-accent"
            >
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    'h-1.5 w-1.5 shrink-0 rounded-full',
                    signal.attention === 'input' ? 'bg-warning' : 'bg-primary',
                  )}
                />
                <span className="min-w-0 flex-1 truncate font-medium">{signal.title}</span>
                {signal.attention === 'input' && (
                  <span className="shrink-0 rounded bg-warning-background px-1 py-0.5 text-[10px] font-medium leading-none text-warning">
                    {t('nav.runningNeedsInput')}
                  </span>
                )}
                {signal.totalSteps != null && signal.totalSteps > 0 && (
                  <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                    {Math.min(signal.completedSteps, signal.totalSteps)}/{signal.totalSteps}
                  </span>
                )}
              </span>
              {signal.stepLabel && (
                <span className="mt-0.5 block truncate pl-3 text-[10px] text-muted-foreground">
                  {signal.stepLabel}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
      {signals.length > 3 && (
        <p className="px-2 pt-1 text-[10px] text-muted-foreground" data-testid="sidebar-running-more">
          {t('nav.runningMore', { count: signals.length - 3 })}
        </p>
      )}
    </section>
  );
}
