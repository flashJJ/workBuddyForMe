'use client';

import type { Provider } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Spinner } from '@/components/common/state';
import { useI18n } from '@/lib/i18n/use-i18n';
import { ProviderCard } from '../providers/provider-card';
import { ProviderHealthPanel } from '../providers/provider-health-panel';

interface ProviderListProps {
  mounted: boolean;
  isLoading: boolean;
  isError: boolean;
  providers: Provider[] | undefined;
  demoEnabled: boolean;
  onCreate: () => void;
  onEdit: (provider: Provider) => void;
  onRetry: () => void;
}

/** 供应商列表区（从 settings-page 外迁，守住单文件行数上限） */
export function SettingsProviderList({
  mounted,
  isLoading,
  isError,
  providers,
  demoEnabled,
  onCreate,
  onEdit,
  onRetry,
}: ProviderListProps) {
  const { t } = useI18n();
  return (
    <>
      {mounted && isLoading && <Spinner />}
      {mounted && isError && <ErrorState message={t('settings.loadError')} onRetry={onRetry} />}
      {mounted && !isLoading && !isError && providers && (
        <div className="space-y-4" data-testid="provider-list">
          {providers.length === 0 && !demoEnabled && (
            <EmptyState
              title={t('settings.empty.title')}
              description={t('settings.empty.description')}
              action={
                <Button type="button" onClick={onCreate}>
                  {t('settings.empty.action')}
                </Button>
              }
            />
          )}
          {providers.map((provider) => (
            <ProviderCard key={provider.id} provider={provider} onEdit={onEdit} />
          ))}
        </div>
      )}
      {mounted && !isLoading && !isError && <ProviderHealthPanel />}
    </>
  );
}

/** 设置页内搜索条（普通/高级两种模式共用；输入即跨全部面板搜索并展开高级） */
export function SettingsSearchBar({
  query,
  onQueryChange,
  matchedCount,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  matchedCount: number;
}) {
  const { t } = useI18n();
  const searching = query.trim().length > 0;
  return (
    <div className="sticky top-0 z-10 space-y-2 rounded-lg border bg-ui-card p-4 backdrop-blur">
      <div className="flex items-center gap-2">
        <input
          id="settings-search"
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={t('settings.registry.search.placeholder')}
          aria-label={t('settings.registry.search.label')}
          data-testid="settings-search"
          className="w-full rounded-lg border bg-ui-control px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground"
        />
        {searching && (
          <button
            type="button"
            onClick={() => onQueryChange('')}
            className="shrink-0 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted/40 hover:text-foreground"
          >
            {t('settings.registry.search.clear')}
          </button>
        )}
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {searching
          ? t('settings.registry.search.count', { count: matchedCount })
          : t('settings.registry.search.hint')}
      </p>
    </div>
  );
}

/** 普通/高级设置模式切换条（v7.14 设置减法；写 settingsMode 不删任何旧面板） */
export function SettingsModeBar({
  mode,
  onSwitch,
  disabled,
}: {
  mode: 'simple' | 'advanced';
  onSwitch: (next: 'simple' | 'advanced') => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      className="flex items-center justify-between gap-2 rounded-lg border bg-ui-card px-3 py-2"
      data-testid="settings-mode-bar"
    >
      <span className="text-xs text-muted-foreground">{t('settingsSimple.modeLabel')}</span>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant={mode === 'simple' ? 'default' : 'outline'}
          disabled={disabled}
          data-testid="settings-mode-simple"
          onClick={() => onSwitch('simple')}
        >
          {t('settingsSimple.modeSimple')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode === 'advanced' ? 'default' : 'outline'}
          disabled={disabled}
          data-testid="settings-mode-advanced"
          onClick={() => onSwitch('advanced')}
        >
          {t('settingsSimple.modeAdvanced')}
        </Button>
      </div>
    </div>
  );
}
