'use client';

import Link from 'next/link';
import type { WorkSignal } from '@wbfm/shared';
import { useI18n } from '@/lib/i18n/use-i18n';

/**
 * 工作台展开态的「最近失败」列表（2027-01-02）：
 * 展示失败类终态（failed/interrupted/budget_exceeded，信号保留窗口内）最多 2 条，
 * 含标题、失败原因与深链；超出显示「另有 N 项」。桌面端可见，移动端窄侧栏隐藏。
 */
export function WorkbenchFailedList({ signals }: { signals: WorkSignal[] }) {
  const { t } = useI18n();
  return (
    <section
      className="hidden pb-1 md:block"
      aria-label={t('nav.recentFailures')}
      data-testid="sidebar-failed-list"
    >
      <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-destructive">
        {t('nav.recentFailures')}
      </p>
      <ul className="space-y-1">
        {signals.slice(0, 2).map((signal) => (
          <li key={signal.key}>
            <Link
              href={signal.deepLink}
              draggable={false}
              title={signal.errorReason ?? signal.title}
              data-testid={`sidebar-failed-item-${signal.source}-${signal.runId}`}
              className="block rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-xs transition-colors hover:bg-destructive/10"
            >
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-destructive" />
                <span className="min-w-0 flex-1 truncate font-medium">{signal.title}</span>
              </span>
              {signal.errorReason && (
                <span className="mt-0.5 line-clamp-1 block pl-3 text-[10px] text-destructive">
                  {signal.errorReason}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
      {signals.length > 2 && (
        <p className="px-2 pt-1 text-[10px] text-muted-foreground" data-testid="sidebar-failed-more">
          {t('nav.runningMore', { count: signals.length - 2 })}
        </p>
      )}
    </section>
  );
}
