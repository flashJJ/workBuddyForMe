'use client';

import * as React from 'react';
import type { Provider } from '@wbfm/shared/types';
import { DEMO_PROVIDER_ID } from '@wbfm/shared/constants';
import { Button } from '@/components/ui/button';
import { PageHeader, PageShell } from '@/components/layout/page-header';
import { EmptyState } from '@/components/common/state';
import { useProviders, useSettings, useUpdateSettings } from '@/lib/hooks/provider';
import { useI18n } from '@/lib/i18n/use-i18n';
import { cn } from '@/lib/utils';
import { CapabilityHealthCard } from '@/features/capability-center';
import { ProviderFormDialog } from '../providers/provider-form-dialog';
import { SimpleSettings } from '../simple';
import { SettingsModeBar, SettingsProviderList, SettingsSearchBar } from './settings-extras';
import {
  SETTINGS_PANELS,
  SETTINGS_SECTIONS,
  matchesSettingsQuery,
  settingsPanelAnchor,
  settingsPanelHaystack,
  settingsSectionAnchor,
  shouldForceMountSettingsSection,
  resolveSettingsHash,
  type SettingsPanelId,
  type SettingsSectionId,
} from '@/lib/settings/catalog';
import { createSettingsPanelEntries } from './settings-registry';
import { SettingsSectionGate } from './settings-section-gate';
import { SettingsSectionNav } from './settings-section-nav';
import { SettingsQuickLinks } from './settings-quick-links';
import {
  SettingsPinButton,
  SettingsShortcuts,
  useSettingsShortcuts,
} from './settings-shortcuts';

const SECTION_LABELS = new Map(SETTINGS_SECTIONS.map((section) => [section.id, section.labelKey]));

/**
 * 设置中心：面板元数据来自 settings-index / settings-registry。
 * 顶部搜索按标题、描述与中英别名过滤面板；`#panel-*` 深链直达面板，`#setting-*` 直达分组。
 */
export function SettingsPage({ autoCreateCard = false }: { autoCreateCard?: boolean }) {
  const { t } = useI18n();
  const { data: providers, isLoading, isError, refetch } = useProviders();
  const { data: settings } = useSettings();
  const updateSettings = useUpdateSettings();
  const [modeOverride, setModeOverride] = React.useState<'simple' | 'advanced' | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Provider | null>(null);
  const [query, setQuery] = React.useState('');
  const [highlight, setHighlight] = React.useState<string | null>(null);
  const [activeHash, setActiveHash] = React.useState('');
  const shortcuts = useSettingsShortcuts();
  // 水合门控：供应商查询态在 SSR 与客户端首帧不一致，直接据此切结构会水合失配（React #418/#422）。
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  // v2.4 M1：内置 demo 供应商由「演示模式」开关管理，不在通用供应商列表中出现
  const visibleProviders = providers?.filter((provider) => provider.id !== DEMO_PROVIDER_ID);
  const demoEnabled = settings?.demoModeEnabled === true;

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const openEdit = (provider: Provider) => {
    setEditing(provider);
    setDialogOpen(true);
  };

  const searching = query.trim().length > 0;
  const resolvedHash = resolveSettingsHash(activeHash);
  const hashSection = resolvedHash.section;
  const mode = modeOverride ?? (settings?.settingsMode === 'advanced' ? 'advanced' : 'simple');

  const switchMode = (next: 'simple' | 'advanced') => {
    setModeOverride(next);
    updateSettings.mutate({ settingsMode: next });
  };

  const providerListNode = (
    <SettingsProviderList
      mounted={mounted}
      isLoading={isLoading}
      isError={isError}
      providers={visibleProviders}
      demoEnabled={demoEnabled}
      onCreate={openCreate}
      onEdit={openEdit}
      onRetry={() => void refetch()}
    />
  );

  const matched = new Set<SettingsPanelId>();
  if (searching) {
    for (const meta of SETTINGS_PANELS) {
      const haystack = settingsPanelHaystack(meta, {
        label: t(meta.labelKey),
        description: t(meta.descriptionKey),
        sectionLabel: t(SECTION_LABELS.get(meta.section) ?? meta.labelKey),
      });
      if (matchesSettingsQuery(haystack, query)) matched.add(meta.id);
    }
  }
  const visibleIds = new Set(
    searching ? [...matched] : SETTINGS_PANELS.map((entry) => entry.id),
  );
  const entries = createSettingsPanelEntries({
    autoCreateCard, providers: providerListNode, panelIds: visibleIds,
  });

  // 深链：首帧与 hashchange 都滚动定位，并短暂高亮目标面板
  React.useEffect(() => {
    let highlightTimer: ReturnType<typeof setTimeout> | undefined;
    let scrollTimer: ReturnType<typeof setTimeout> | undefined;
    const focusHash = () => {
      const hash = decodeURIComponent(window.location.hash.replace(/^#/, ''));
      setActiveHash(hash);
      if (!hash) return;
      // 深链指向旧面板/分组：自动切到高级视图，保证 #panel-* / #setting-* 永远可达
      if (hash.startsWith('panel-') || hash.startsWith('setting-')) setModeOverride('advanced');
      // 搜索过滤可能隐藏目标面板，先清空再滚动
      setQuery('');
      if (scrollTimer) clearTimeout(scrollTimer);
      const startedAt = Date.now();
      const targetId = resolveSettingsHash(hash).targetId;
      const locate = () => {
        const target = document.getElementById(targetId);
        if (!target) {
          if (Date.now() - startedAt < 1000) scrollTimer = setTimeout(locate, 16);
          return;
        }
        if (targetId.startsWith('panel-')) shortcuts.remember(targetId.slice('panel-'.length));
        // 直接 hash 可能跨越十几个重型面板：即时定位，避免长距离 smooth 动画被布局更新拖住。
        target.scrollIntoView({ block: 'start', behavior: 'auto' });
        setHighlight(targetId);
        if (highlightTimer) clearTimeout(highlightTimer);
        highlightTimer = setTimeout(() => setHighlight(null), 2400);
      };
      scrollTimer = setTimeout(locate, 0);
    };
    const raf = requestAnimationFrame(focusHash);
    window.addEventListener('hashchange', focusHash);
    return () => {
      cancelAnimationFrame(raf);
      if (highlightTimer) clearTimeout(highlightTimer);
      if (scrollTimer) clearTimeout(scrollTimer);
      window.removeEventListener('hashchange', focusHash);
    };
  }, [shortcuts.remember]);

  const jumpToSection = (id: SettingsSectionId) => {
    setQuery('');
    setActiveHash(settingsSectionAnchor(id));
    requestAnimationFrame(() => {
      document.getElementById(settingsSectionAnchor(id))?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  };

  const openPanel = (id: string) => {
    setQuery('');
    setActiveHash(settingsPanelAnchor(id));
    const anchor = settingsPanelAnchor(id);
    if (window.location.hash === `#${anchor}`) {
      window.dispatchEvent(new Event('hashchange'));
    } else {
      window.location.hash = `#${anchor}`;
    }
  };

  /** 普通模式卡片直达高级面板：切高级（持久化）并打开目标锚点 */
  const openAdvanced = (id: SettingsPanelId) => {
    setModeOverride('advanced');
    updateSettings.mutate({ settingsMode: 'advanced' });
    openPanel(id);
  };

  return (
    <PageShell
      header={
        <PageHeader
          title={t('settings.title')}
          description={t('settings.description')}
          actions={
            <Button type="button" onClick={openCreate}>
              {t('settings.addProvider')}
            </Button>
          }
        />
      }
    >
      {mode === 'simple' && !searching ? (
        <div className="mx-auto w-full max-w-4xl space-y-4">
          <SettingsSearchBar query={query} onQueryChange={setQuery} matchedCount={matched.size} />
          <SimpleSettings
            onOpenAdvanced={openAdvanced}
            onSwitchToAdvanced={() => switchMode('advanced')}
          />
          <ProviderFormDialog open={dialogOpen} onOpenChange={setDialogOpen} provider={editing} />
        </div>
      ) : (
      <div className="mx-auto flex w-full max-w-6xl gap-8">
        {/* 左侧：设置主内容 */}
        <div className="min-w-0 flex-1 space-y-8">
          <CapabilityHealthCard />
          <SettingsModeBar mode={mode} onSwitch={switchMode} disabled={updateSettings.isPending} />
          {/* 页内搜索：按标题 / 描述 / 中英别名过滤面板 */}
          <SettingsSearchBar query={query} onQueryChange={setQuery} matchedCount={matched.size} />

          {!searching && shortcuts.ids.length > 0 && (
            <SettingsShortcuts ids={shortcuts.ids} onOpen={openPanel} />
          )}
          {!searching && shortcuts.ids.length === 0 && (
            <SettingsQuickLinks onOpen={openPanel} />
          )}

          {SETTINGS_SECTIONS.map((section) => {
            const sectionEntries = entries.filter(
              (entry) => entry.meta.section === section.id && (!searching || matched.has(entry.meta.id)),
            );
            if (sectionEntries.length === 0) return null;
            return (
              <div key={section.id} data-testid={`settings-section-${section.id}`}>
                <div
                  id={settingsSectionAnchor(section.id)}
                  className="scroll-mt-24 border-b pb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground"
                >
                  {t(section.labelKey)}
                </div>
                <SettingsSectionGate
                  section={section.id}
                  forceMount={shouldForceMountSettingsSection(searching, hashSection, section.id)}
                >
                  {sectionEntries.map((entry) => {
                    const anchor = settingsPanelAnchor(entry.meta.id);
                    return (
                      <div
                        key={entry.meta.id}
                        id={anchor}
                        data-testid={`settings-panel-${entry.meta.id}`}
                        className={cn(
                          'group relative scroll-mt-24 rounded-lg transition-shadow',
                          highlight === anchor && 'ring-2 ring-primary/60',
                        )}
                      >
                        <SettingsPinButton
                          id={entry.meta.id}
                          pinned={shortcuts.isPinned(entry.meta.id)}
                          onToggle={() => shortcuts.togglePin(entry.meta.id)}
                        />
                        {entry.render()}
                      </div>
                    );
                  })}
                </SettingsSectionGate>
              </div>
            );
          })}

          {searching && matched.size === 0 && (
            <EmptyState
              title={t('settings.registry.search.empty')}
              description={t('settings.registry.search.hint')}
              action={
                <Button type="button" onClick={() => setQuery('')}>
                  {t('settings.registry.search.clear')}
                </Button>
              }
            />
          )}

          <ProviderFormDialog open={dialogOpen} onOpenChange={setDialogOpen} provider={editing} />
        </div>

        <SettingsSectionNav onJump={jumpToSection} />
      </div>
      )}
    </PageShell>
  );
}
