'use client';

import * as React from 'react';
import type { SelfTimelineEntry } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfTimeline } from './use-self-temporal';

const PAGE_SIZE = 20;

/** 审计时间是 ISO UTC，展示必须回到本地日，否则东八区凌晨会显示前一天 */
function localDayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** v5.10 时间线：档案 / 里程碑 / 纪念日 / 高重要度记忆，默认折叠 */
export function SelfTimeline() {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [offset, setOffset] = React.useState(0);
  const [items, setItems] = React.useState<SelfTimelineEntry[]>([]);
  const { data } = useSelfTimeline(PAGE_SIZE, offset);

  React.useEffect(() => {
    // 分页切换期间旧页数据仍在缓存：偏移不匹配时丢弃，避免把第二页当第一页覆盖
    if (!data || data.offset !== offset) return;
    setItems((prev) => {
      if (data.offset === 0) return data.entries;
      const seen = new Set(prev.map((entry) => entry.id));
      return [...prev, ...data.entries.filter((entry) => !seen.has(entry.id))];
    });
  }, [data, offset]);

  // 重新展开时回到第一页：面板停留期间新增的纪念日/记忆才能出现在列表里
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) setOffset(0);
  };

  return (
    <div className="space-y-2 rounded-lg border bg-ui-control/40 p-3" data-testid="self-timeline">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{t('self.timeline.title')}</p>
        <Button type="button" size="sm" variant="ghost" onClick={toggle}>
          {open ? t('self.timeline.collapse') : t('self.timeline.expand')}
        </Button>
      </div>
      {open ? (
        items.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('self.timeline.empty')}</p>
        ) : (
          <>
            <ol className="space-y-2 border-l pl-3">
              {items.map((entry) => (
                <li key={entry.id} className="space-y-0.5" data-testid="self-timeline-item">
                  <p className="text-xs text-muted-foreground">
                    {localDayLabel(entry.at)} · {t(`self.timeline.kinds.${entry.kind}`)}
                  </p>
                  <p className="text-sm">{entry.title}</p>
                </li>
              ))}
            </ol>
            {data?.nextOffset !== null && data?.nextOffset !== undefined ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="self-timeline-more"
                onClick={() => setOffset(data.nextOffset ?? 0)}
              >
                {t('self.timeline.loadMore')}
              </Button>
            ) : null}
          </>
        )
      ) : null}
    </div>
  );
}
