'use client';

import * as React from 'react';
import Link from 'next/link';
import type { WorkSignal } from '@wbfm/shared';
import { useI18n } from '@/lib/i18n/use-i18n';
import { WORK_SOURCE_KEYS } from './work-source';

/**
 * 工作台展开态的「最近失败」列表（2027-01-02）：
 * 展示失败类终态（failed/interrupted/budget_exceeded，信号保留窗口内）默认最多 2 条，
 * 含来源徽标、标题、失败原因与深链；超出可展开全部/收起。桌面端可见，移动端窄侧栏隐藏。
 */
export function WorkbenchFailedList({ signals }: { signals: WorkSignal[] }) {
  const { t } = useI18n();
  const [showAll, setShowAll] = React.useState(false);
  const visible = showAll ? signals : signals.slice(0, 2);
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
        {visible.map((signal) => (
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
                <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] leading-none text-muted-foreground">
                  {t(WORK_SOURCE_KEYS[signal.source])}
                </span>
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
        <button
          type="button"
          onClick={() => setShowAll((prev) => !prev)}
          aria-expanded={showAll}
          data-testid="sidebar-failed-toggle"
          className="px-2 pt-1 text-[10px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
        >
          {showAll
            ? t('nav.runningCollapse')
            : t('nav.runningShowAll', { count: signals.length - 2 })}
        </button>
      )}
    </section>
  );
}
