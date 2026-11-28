'use client';

import type { SelfTemporalOverview } from '@wbfm/shared/types';
import { useI18n } from '@/lib/i18n/use-i18n';

/** v5.10「这一周」：相处天数、本周统计与下一个日子（全部本地数据） */
export function SelfReviewCard({ temporal }: { temporal: SelfTemporalOverview }) {
  const { t } = useI18n();
  const next = temporal.nextDate;
  const stats = [
    { label: t('self.review.memories'), value: temporal.weekly.memories },
    { label: t('self.review.milestones'), value: temporal.weekly.milestones },
    { label: t('self.review.initiatives'), value: temporal.weekly.initiatives },
    { label: t('self.review.replies'), value: temporal.weekly.replies },
  ];

  return (
    <div className="space-y-2 rounded-lg border bg-ui-control/40 p-3" data-testid="self-review-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{t('self.review.title')}</p>
        <span className="text-xs text-muted-foreground">
          {t('self.review.days', { days: temporal.daysTogether })}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stats.map((item) => (
          <div key={item.label} className="rounded-lg border bg-ui-card px-2 py-1.5">
            <p className="text-xs text-muted-foreground">{item.label}</p>
            <p className="text-base font-semibold">{item.value}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {next
          ? next.daysUntil === 0
            ? t('self.review.nextToday', { title: next.title })
            : t('self.review.next', {
                title: next.title,
                days: next.daysUntil ?? 0,
              })
          : t('self.review.noNext')}
      </p>
    </div>
  );
}
