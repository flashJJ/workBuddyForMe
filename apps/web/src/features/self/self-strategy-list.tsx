'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfMutations, useSelfStrategies } from './use-self';

/** 自学习策略：置信度、试次与成功数；用户可手动退役 */
export function SelfStrategyList() {
  const { t } = useI18n();
  const toast = useToast();
  const [showRetired, setShowRetired] = React.useState(false);
  const { data, isLoading } = useSelfStrategies(showRetired ? 'retired' : 'active');
  const { retireStrategy } = useSelfMutations();

  const retire = async (id: string) => {
    try {
      await retireStrategy.mutateAsync(id);
      toast.success(t('self.strategies.retired'));
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const strategies = data?.strategies ?? [];

  return (
    <div className="space-y-3 rounded-lg border bg-ui-control/40 p-3" data-testid="self-strategy-list">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{t('self.strategies.title')}</p>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="h-3.5 w-3.5"
            data-testid="self-strategy-show-retired"
            checked={showRetired}
            onChange={(event) => setShowRetired(event.target.checked)}
          />
          {t('self.strategies.showRetired')}
        </label>
      </div>

      {isLoading ? null : strategies.length === 0 ? (
        <EmptyState title={t('self.strategies.empty')} description={t('self.stats.strategies')} />
      ) : (
        <ul className="max-h-72 space-y-2 overflow-y-auto">
          {strategies.map((strategy) => (
            <li
              key={strategy.id}
              className="space-y-1 rounded-lg border bg-ui-card p-2 text-sm"
              data-testid="self-strategy-row"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="rounded bg-muted px-1.5 py-0.5">{strategy.domain}</span>
                <span>{t('self.strategies.confidence', { value: strategy.confidence.toFixed(2) })}</span>
                <span>
                  {t('self.strategies.trials', {
                    trials: strategy.trials,
                    successes: strategy.successes,
                  })}
                </span>
                {strategy.status === 'retired' && <span>{t('self.strategies.retired')}</span>}
              </div>
              <p className="whitespace-pre-wrap">{strategy.statement}</p>
              {strategy.status === 'active' && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-testid="self-strategy-retire"
                  disabled={retireStrategy.isPending}
                  onClick={() => void retire(strategy.id)}
                >
                  {t('self.strategies.retire')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
