'use client';

import * as React from 'react';
import { MEMORY_EVENT_RETENTION_DEFAULT_DAYS } from '@wbfm/shared/constants';
import { Button } from '@/components/ui/button';
import { ErrorState, Skeleton } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useMemoryConsolidate, useMemoryStats } from '@/lib/hooks/assistant';
import { useSettings, useUpdateSettings } from '@/lib/hooks/provider';
import { useI18n } from '@/lib/i18n/use-i18n';
import { StatsBody } from './stats/memory-stats-parts';

/**
 * v2.28 P0/P1：记忆统计卡。
 * 直接展示后端 /api/memories/stats 口径，前端只做格式化，不重算比例；
 * 底部提供审计保留期配置与最近一次轮转时间。
 */
export function MemoryStatsCard() {
  const { t, locale } = useI18n();
  const { data: stats, isLoading, isError, refetch } = useMemoryStats();
  const { data: settings } = useSettings();
  const updateSettings = useUpdateSettings();
  const consolidate = useMemoryConsolidate();
  const toast = useToast();
  // 查询态在 SSR 与客户端首帧不一致，直接据此切结构会水合失配（React #418/#422）。
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  const retention =
    settings?.memoryEventRetentionDays ?? MEMORY_EVENT_RETENTION_DEFAULT_DAYS;
  const changeRetention = async (value: number) => {
    try {
      await updateSettings.mutateAsync({ memoryEventRetentionDays: value });
    } catch {
      toast.error(t('memory.stats.retentionSaveFailed'));
    }
  };
  const runConsolidate = async () => {
    try {
      const summary = await consolidate.mutateAsync();
      toast.success(
        t('memory.stats.consolidateDone', {
          archived: summary.archived,
          merged: summary.mergedSubjects,
          edges: summary.edgesRemoved,
        }),
      );
    } catch {
      toast.error(t('memory.stats.consolidateFailed'));
    }
  };

  return (
    <div className="rounded-lg border bg-muted/20 p-3" data-testid="memory-stats-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium">{t('memory.stats.title')}</h3>
          <p className="text-xs text-muted-foreground">{t('memory.stats.description')}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="memory-stats-refresh"
          onClick={() => void refetch()}
        >
          {t('memory.stats.refresh')}
        </Button>
      </div>

      {mounted && isLoading && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Array.from({ length: 12 }, (_, index) => (
            <Skeleton key={index} className="h-12" />
          ))}
        </div>
      )}
      {mounted && isError && (
        <ErrorState message={t('memory.stats.loadFailed')} onRetry={() => void refetch()} />
      )}
      {mounted && !isLoading && !isError && stats && (
        <StatsBody
          stats={stats}
          locale={locale}
          retention={retention}
          retentionDisabled={!settings}
          onRetentionChange={(value) => void changeRetention(value)}
          onConsolidate={() => void runConsolidate()}
          consolidating={consolidate.isPending}
        />
      )}
    </div>
  );
}
