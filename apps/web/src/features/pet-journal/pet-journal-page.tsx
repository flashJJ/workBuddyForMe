'use client';

import * as React from 'react';
import { ChevronLeft, ChevronRight, Clapperboard, NotebookPen, Sparkles } from 'lucide-react';
import type {
  PetScriptGenerationResult,
  PetScriptJournalItem,
} from '@wbfm/shared/schemas';
import { ErrorState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { PageHeader, PageShell } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiPost } from '@/lib/api/client';
import { useI18n } from '@/lib/i18n/use-i18n';
import { usePetJournal } from './use-pet-journal';
import { JournalDay } from './journal-day';

function dateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** 只做整日偏移，避免夏令时/时区把结果带到前一天 */
function shiftDate(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  return dateKey(new Date(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days));
}

/** P8.6 日常回顾：某天生成了哪些剧情、演了几场；v6.0 M5 支持重演与删除 */
export function PetJournalPage() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const today = React.useMemo(() => dateKey(new Date()), []);
  const [date, setDate] = React.useState(today);
  const { data, loading, error, reload, remove } = usePetJournal(date);
  const isToday = date === today;
  const [generating, setGenerating] = React.useState(false);

  // v6.18：主动触发一次 AI 生成；成功后回到今天并刷新列表
  const generate = React.useCallback(async () => {
    if (generating) return;
    setGenerating(true);
    try {
      const result = await apiPost<PetScriptGenerationResult>('/api/pet/script', {});
      if (!result.ok) {
        toast.error(
          t('pet.journal.generateFallback', { reason: result.issues[0] ?? result.reason }),
        );
        return;
      }
      const first = result.scenes[0];
      const label = first ? (result.sceneMeta[first.id]?.theme ?? first.id) : '';
      toast.success(t('pet.journal.generated', { title: label }));
      if (isToday) await reload();
      else setDate(today);
    } catch (error) {
      toast.error(
        t('pet.journal.generateFailed', {
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setGenerating(false);
    }
  }, [generating, isToday, reload, t, toast, today]);

  const replay = React.useCallback((item: PetScriptJournalItem) => {
    window.location.assign(`/stage?stage=script&scene=${encodeURIComponent(item.sceneId)}`);
  }, []);
  // v6.18：手动开演内置小剧场；Electron 走舞台窗，裸浏览器回落到路由
  const openTheater = React.useCallback(() => {
    const bridge = window.wbfm?.stage;
    if (bridge) {
      void bridge.open({ theater: true });
      return;
    }
    window.location.assign('/stage?stage=play');
  }, []);
  const deleteItem = React.useCallback(
    async (item: PetScriptJournalItem) => {
      try {
        await remove(item.sceneId);
        toast.success(t('pet.journal.deleted'));
      } catch {
        toast.error(t('pet.journal.deleteFailed'));
      }
    },
    [remove, t, toast],
  );

  return (
    <PageShell
      header={
        <PageHeader
          title={t('pet.journal.title')}
          description={t('pet.journal.description')}
          icon={<NotebookPen className="h-5 w-5" />}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={generating}
                onClick={() => void generate()}
              >
                <Sparkles className="h-4 w-4" />
                {generating ? t('pet.journal.generating') : t('pet.journal.generate')}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={openTheater}>
                <Clapperboard className="h-4 w-4" />
                {t('pet.journal.openTheater')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={t('pet.journal.prevDay')}
                onClick={() => setDate(shiftDate(date, -1))}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Input
                type="date"
                className="h-8 w-40"
                aria-label={t('pet.journal.pickDate')}
                value={date}
                max={today}
                onChange={(event) => {
                  if (event.target.value) setDate(event.target.value);
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={t('pet.journal.nextDay')}
                disabled={isToday}
                onClick={() => setDate(shiftDate(date, 1))}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              {!isToday && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setDate(today)}>
                  {t('pet.journal.today')}
                </Button>
              )}
            </div>
          }
        />
      }
    >
      <div className="mx-auto max-w-3xl space-y-4">
        {loading ? <Spinner label={t('pet.journal.loading')} /> : null}
        {!loading && error ? (
          <ErrorState message={t('pet.journal.loadFail')} description={error} onRetry={reload} />
        ) : null}
        {!loading && !error && data ? (
          <JournalDay day={data} locale={locale} onReplay={replay} onDelete={(item) => void deleteItem(item)} />
        ) : null}
      </div>
    </PageShell>
  );
}
