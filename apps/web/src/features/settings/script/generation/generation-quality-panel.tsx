'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import type {
  GenerationFailureCategory,
  GenerationQualityReport,
  PrimitiveCoverage,
} from '@wbfm/shared/schemas';
import { Button } from '@/components/ui/button';
import { apiGet } from '@/lib/api/client';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';

/**
 * v6.15 M3：生成质量报告（失败原因 / 原语覆盖 / 降级 Top N）。
 *
 * 数据来自服务端只读聚合；面板只格式化与导出，不触发重新生成。
 */
const QUERY_KEY = ['pet-script-generation-quality'] as const;

const CATEGORY_KEYS: Record<GenerationFailureCategory, MessageKey> = {
  actor: 'settings.script.generation.category.actor',
  prop: 'settings.script.generation.category.prop',
  scene: 'settings.script.generation.category.scene',
  guest: 'settings.script.generation.category.guest',
  timing: 'settings.script.generation.category.timing',
  rhythm: 'settings.script.generation.category.rhythm',
  primitive: 'settings.script.generation.category.primitive',
  provider: 'settings.script.generation.category.provider',
  other: 'settings.script.generation.category.other',
};

const COVERAGE_ROWS: ReadonlyArray<{
  field: 'poses' | 'behaviors' | 'motions';
  label: MessageKey;
}> = [
  { field: 'poses', label: 'settings.script.generation.poses' },
  { field: 'behaviors', label: 'settings.script.generation.behaviors' },
  { field: 'motions', label: 'settings.script.generation.motions' },
];

export interface GenerationQualityViewProps {
  report: GenerationQualityReport | null;
  unavailable: boolean;
  onRefresh: () => void;
  onExport?: (report: GenerationQualityReport) => void;
}

function coverageText(
  coverage: PrimitiveCoverage,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const used = `${coverage.used}/${coverage.total}`;
  if (coverage.unused.length === 0) {
    return `${used} · ${t('settings.script.generation.allUsed')}`;
  }
  return `${used} · ${t('settings.script.generation.unused', { count: coverage.unused.length })}（${coverage.unused
    .slice(0, 8)
    .join(', ')}${coverage.unused.length > 8 ? '…' : ''}）`;
}

export function GenerationQualityView(props: GenerationQualityViewProps) {
  const { t } = useI18n();
  const report = props.report;

  return (
    <section className="space-y-2 border-t pt-3" data-testid="generation-quality">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">{t('settings.script.generation.title')}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('settings.script.generation.hint')}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={props.onRefresh}
          data-testid="generation-quality-refresh"
        >
          {t('settings.script.generation.refresh')}
        </Button>
      </div>

      {props.unavailable ? (
        <p className="text-xs text-muted-foreground" data-testid="generation-quality-unavailable">
          {t('settings.script.generation.unavailable')}
        </p>
      ) : !report ? (
        <p className="text-xs text-muted-foreground">{t('settings.script.generation.title')}…</p>
      ) : report.window.outcomes === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="generation-quality-empty">
          {t('settings.script.generation.empty')}
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground" data-testid="generation-quality-window">
            {t('settings.script.generation.window', {
              outcomes: report.window.outcomes,
              failed: report.window.failed,
            })}
          </p>
          <p className="text-xs text-muted-foreground" data-testid="generation-quality-staging">
            {t('settings.script.generation.staging', {
              avg: report.staging.avgScore,
              low: report.staging.lowScore,
              camera: report.staging.cameraSwitches,
              acts: report.staging.actScenes,
            })}
          </p>

          <div>
            <p className="text-xs font-medium">{t('settings.script.generation.failures')}</p>
            {report.failures.length === 0 ? (
              <p className="mt-0.5 text-xs text-muted-foreground" data-testid="generation-quality-no-failures">
                {t('settings.script.generation.noFailures')}
              </p>
            ) : (
              <ul className="mt-0.5 space-y-0.5 text-xs" data-testid="generation-quality-failures">
                {report.failures.map((bucket) => (
                  <li key={bucket.category}>
                    <span className="font-medium">{t(CATEGORY_KEYS[bucket.category])}</span> ×
                    {bucket.count}
                    {bucket.samples[0] ? (
                      <span className="text-muted-foreground"> · {bucket.samples[0]}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <p className="text-xs font-medium">{t('settings.script.generation.coverage')}</p>
            <ul className="mt-0.5 space-y-0.5 text-xs text-muted-foreground" data-testid="generation-quality-coverage">
              {COVERAGE_ROWS.map((row) => (
                <li key={row.field}>
                  {t(row.label)}：{coverageText(report.coverage[row.field], t)}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="text-xs font-medium">{t('settings.script.generation.degraded')}</p>
            {report.degradedTop.length === 0 ? (
              <p className="mt-0.5 text-xs text-muted-foreground" data-testid="generation-quality-no-degraded">
                {t('settings.script.generation.noDegraded')}
              </p>
            ) : (
              <ul className="mt-0.5 space-y-0.5 text-xs" data-testid="generation-quality-degraded">
                {report.degradedTop.map((entry) => (
                  <li key={entry.reason}>
                    {entry.reason} ×{entry.count}
                    <span className="text-muted-foreground"> · {entry.sample}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => props.onExport?.(report)}
            data-testid="generation-quality-export"
          >
            {t('settings.script.generation.export')}
          </Button>
        </>
      )}
    </section>
  );
}

function downloadReport(report: GenerationQualityReport): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'wbfm-generation-quality.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 数据容器：读只读报告；导出仅在客户端下载，不上传 */
export function GenerationQualityPanel() {
  const query = useVisibleQuery({
    queryKey: QUERY_KEY,
    queryFn: () => apiGet<GenerationQualityReport>('/api/pet/script/quality/generation'),
    staleTime: 60_000,
  });

  return (
    <GenerationQualityView
      report={query.data ?? null}
      unavailable={query.isError}
      onRefresh={() => void query.refetch()}
      onExport={downloadReport}
    />
  );
}
