'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useVoiceSettings } from '@/features/voice';
import { downloadSelfExport, useSelfMutations, useSelfOverview } from './use-self';
import { SelfSwitches } from './self-switches';
import { SelfProfileCard } from './self-profile-card';
import { SelfNarrativeCard } from './self-narrative-card';
import { SelfMemoryList } from './self-memory-list';
import { SelfDesireList } from './self-desire-list';
import { SelfStrategyList } from './self-strategy-list';
import { SelfAuditList } from './self-audit-list';
import { SelfReviewCard } from './temporal/self-review-card';
import { SelfDateList } from './temporal/self-date-list';
import { SelfTimeline } from './temporal/self-timeline';
import { SelfOperatorCard, SelfOperatorSearchCard } from './operator';
import { CharacterBibleCard, LifeBookCard } from './life';

/** 设置页「她的自我」：开关、档案、叙事、记忆、心愿、策略、审计与危险区 */
export function SelfPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, isLoading, isError, refetch } = useSelfOverview();
  const { settings: voiceSettings } = useVoiceSettings();
  const { reset } = useSelfMutations();
  // 提醒真正生效需要三个开关同时打开：自我记忆、主动发起、主动搭话
  const reminderActive =
    data?.settings.selfMemoryEnabled === true &&
    data?.settings.selfInitiativeEnabled === true &&
    voiceSettings?.proactiveEnabled === true;
  // 水合门控：查询态在 SSR 与客户端首帧不一致，直接据此切结构会水合失配
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  const exportFile = async (format: 'json' | 'md') => {
    try {
      await downloadSelfExport(format);
    } catch {
      toast.error(t('self.danger.exportFailed'));
    }
  };

  const resetSelf = async () => {
    const ok = await confirm({
      title: t('self.danger.resetTitle'),
      description: t('self.danger.resetConfirm'),
      confirmText: t('self.danger.reset'),
      danger: true,
    });
    if (!ok) return;
    try {
      const result = await reset.mutateAsync();
      toast.success(
        t('self.danger.resetDone', {
          memories: result.archivedMemories,
          desires: result.archivedDesires,
        }),
      );
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const stats = data
    ? [
        { label: t('self.stats.memories'), value: data.counts.memories },
        { label: t('self.stats.candidates'), value: data.counts.candidates },
        { label: t('self.stats.desires'), value: data.counts.desires },
        { label: t('self.stats.strategies'), value: data.counts.strategies },
      ]
    : [];

  return (
    <section className="space-y-4 rounded-lg border bg-ui-card p-4" data-testid="self-panel">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{t('self.title')}</h2>
          <p className="text-sm text-muted-foreground">{t('self.description')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="self-export-json"
            onClick={() => void exportFile('json')}
          >
            {t('self.danger.exportJson')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="self-export-md"
            onClick={() => void exportFile('md')}
          >
            {t('self.danger.exportMd')}
          </Button>
        </div>
      </div>

      {mounted && isLoading && <Spinner />}
      {mounted && isError && (
        <ErrorState message={t('self.loadError')} onRetry={() => void refetch()} />
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="self-stats">
            {stats.map((item) => (
              <div key={item.label} className="rounded-lg border bg-ui-control/40 p-2">
                <p className="text-xs text-muted-foreground">{item.label}</p>
                <p className="text-lg font-semibold">{item.value}</p>
              </div>
            ))}
          </div>

          <SelfSwitches settings={data.settings} />
          <SelfProfileCard profile={data.profile} enabled={data.settings.selfMemoryEnabled} />
          <SelfReviewCard temporal={data.temporal} />
          <SelfOperatorCard />
          <SelfOperatorSearchCard />
          <SelfNarrativeCard
            narrative={data.profile.narrative}
            version={data.profile.narrativeVersion}
          />
          <CharacterBibleCard />
          <LifeBookCard />

          <SelfDateList initiativeEnabled={reminderActive} />
          <div className="grid gap-4 xl:grid-cols-2">
            <SelfMemoryList />
            <SelfDesireList />
            <SelfStrategyList />
            <SelfAuditList />
          </div>
          <SelfTimeline />

          <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
            <p className="text-sm font-medium">{t('self.danger.title')}</p>
            <p className="text-xs text-muted-foreground">{t('self.danger.hint')}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-destructive"
              data-testid="self-reset"
              disabled={reset.isPending}
              onClick={() => void resetSelf()}
            >
              {t('self.danger.reset')}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
