'use client';

import type { ContentPackRow } from '@wbfm/core/services';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

/**
 * v6.15 M1：内容包管理视图（纯展示）。
 *
 * 列表来自 `/api/content-packs`：来源目录、版本、许可、校验和、问题与启停；
 * 有问题的停用包不允许直接启用，原因逐条展示。
 */
export interface ContentPackManagerProps {
  ready: boolean;
  rows: readonly ContentPackRow[];
  busyId: string | null;
  error: string | null;
  onToggle: (row: ContentPackRow) => void;
  onRefresh: () => void;
}

const BADGE_ON = 'rounded-full bg-ui-control px-2 py-0.5 text-[10px] text-foreground';
const BADGE_OFF = 'rounded-full border px-2 py-0.5 text-[10px] text-muted-foreground';

export function ContentPackManager(props: ContentPackManagerProps) {
  const { t } = useI18n();

  return (
    <section className="space-y-2 border-t pt-3" data-testid="content-pack-manager">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">{t('settings.script.content.manageTitle')}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('settings.script.content.manageHint')}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={props.onRefresh}
          data-testid="content-pack-refresh"
        >
          {t('settings.script.content.refresh')}
        </Button>
      </div>

      {!props.ready ? (
        <p className="text-xs text-muted-foreground">{t('settings.script.content.loading')}</p>
      ) : props.rows.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="content-pack-empty">
          {t('settings.script.content.managerEmpty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {props.rows.map((row) => {
            const blocked = row.status === 'disabled' && row.problems.length > 0;
            return (
              <li
                key={row.id}
                className="rounded-md border bg-ui-row px-2.5 py-2 text-xs"
                data-testid={`content-pack-row-${row.id}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{row.name}</span>
                  <span
                    className={row.status === 'enabled' ? BADGE_ON : BADGE_OFF}
                    data-testid={`content-pack-status-${row.id}`}
                  >
                    {t(
                      row.status === 'enabled'
                        ? 'settings.script.content.statusEnabled'
                        : 'settings.script.content.statusDisabled',
                    )}
                  </span>
                </div>
                <p className="mt-1 text-muted-foreground">
                  {row.id}@{row.version} · {row.kind}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {t('settings.script.content.source')}: {row.sourceDir} ·{' '}
                  {t('settings.script.content.checksums', { count: row.checksums })}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {t('settings.script.content.licenses')}:{' '}
                  {row.licenses.length > 0
                    ? row.licenses.join(', ')
                    : t('settings.script.content.none')}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {t('settings.script.content.counts', row.counts)}
                </p>
                {row.problems.length > 0 && (
                  <ul
                    className="mt-0.5 space-y-0.5 text-[11px] text-destructive"
                    data-testid={`content-pack-problems-${row.id}`}
                  >
                    {row.problems.map((problem) => (
                      <li key={problem}>{problem}</li>
                    ))}
                  </ul>
                )}
                {row.lastError && (
                  <p className="mt-0.5 text-[11px] text-destructive">
                    {t('settings.script.content.lastError')}: {row.lastError}
                  </p>
                )}
                <div className="mt-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={row.status === 'enabled' ? 'outline' : 'default'}
                    disabled={props.busyId === row.id || blocked}
                    onClick={() => props.onToggle(row)}
                    data-testid={`content-pack-toggle-${row.id}`}
                  >
                    {props.busyId === row.id
                      ? t('settings.script.saving')
                      : t(
                          row.status === 'enabled'
                            ? 'settings.script.content.disable'
                            : 'settings.script.content.enable',
                        )}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {props.error && (
        <p className="text-xs text-destructive" data-testid="content-pack-error">
          {props.error}
        </p>
      )}
    </section>
  );
}
