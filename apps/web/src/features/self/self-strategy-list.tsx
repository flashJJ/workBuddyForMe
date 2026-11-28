'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfMutations, useSelfStrategies } from './use-self';

/** 自学习策略：可解释（来源/试次/成功率/锁定）且可编辑 */
export function SelfStrategyList() {
  const { t } = useI18n();
  const toast = useToast();
  const [showRetired, setShowRetired] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState('');
  const { data, isLoading } = useSelfStrategies(showRetired ? 'retired' : 'active');
  const { updateStrategy } = useSelfMutations();

  const run = async (
    id: string,
    body: { statement?: string; locked?: boolean; status?: 'active' | 'retired' },
    success: string,
  ): Promise<boolean> => {
    try {
      await updateStrategy.mutateAsync({ id, ...body });
      toast.success(success);
      return true;
    } catch {
      toast.error(t('self.actionFailed'));
      return false;
    }
  };

  const save = async (id: string) => {
    const statement = draft.trim();
    if (!statement) return;
    if (await run(id, { statement }, t('self.strategies.locked'))) {
      setEditingId(null);
      setDraft('');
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
        <ul className="space-y-2">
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
                {strategy.locked && (
                  <span data-testid="self-strategy-lock-badge">{t('self.strategies.locked')}</span>
                )}
                {strategy.status === 'retired' && <span>{t('self.strategies.retired')}</span>}
              </div>

              {editingId === strategy.id ? (
                <div className="flex flex-wrap gap-1">
                  <input
                    value={draft}
                    maxLength={60}
                    data-testid="self-strategy-input"
                    placeholder={t('self.strategies.editPlaceholder')}
                    className="min-w-0 flex-1 rounded-lg border bg-ui-control px-2 py-1 text-sm"
                    onChange={(event) => setDraft(event.target.value)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    data-testid="self-strategy-save"
                    disabled={updateStrategy.isPending || !draft.trim()}
                    onClick={() => void save(strategy.id)}
                  >
                    {t('self.strategies.save')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditingId(null);
                      setDraft('');
                    }}
                  >
                    {t('self.strategies.cancel')}
                  </Button>
                </div>
              ) : (
                <p className="whitespace-pre-wrap">{strategy.statement}</p>
              )}

              <div className="flex flex-wrap gap-1">
                {editingId !== strategy.id && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="self-strategy-edit"
                    disabled={updateStrategy.isPending}
                    onClick={() => {
                      setEditingId(strategy.id);
                      setDraft(strategy.statement);
                    }}
                  >
                    {t('self.strategies.edit')}
                  </Button>
                )}
                {strategy.locked && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid="self-strategy-unlock"
                    disabled={updateStrategy.isPending}
                    onClick={() => void run(strategy.id, { locked: false }, t('self.strategies.unlock'))}
                  >
                    {t('self.strategies.unlock')}
                  </Button>
                )}
                {strategy.status === 'active' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid="self-strategy-retire"
                    disabled={updateStrategy.isPending}
                    onClick={() => void run(strategy.id, { status: 'retired' }, t('self.strategies.retired'))}
                  >
                    {t('self.strategies.retire')}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid="self-strategy-resume"
                    disabled={updateStrategy.isPending}
                    onClick={() => void run(strategy.id, { status: 'active' }, t('self.strategies.resume'))}
                  >
                    {t('self.strategies.resume')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
