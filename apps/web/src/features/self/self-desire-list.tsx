'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import type { SelfDesire, SelfDesireKind, SelfDesireStatus } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfDesires, useSelfMutations } from './use-self';

const KIND_KEYS: Record<SelfDesireKind, MessageKey> = {
  want: 'self.desires.kinds.want',
  curiosity: 'self.desires.kinds.curiosity',
  care: 'self.desires.kinds.care',
  plan: 'self.desires.kinds.plan',
};

const STATUS_KEYS: Record<SelfDesireStatus, MessageKey> = {
  open: 'self.desires.statuses.open',
  pursuing: 'self.desires.statuses.pursuing',
  satisfied: 'self.desires.statuses.satisfied',
  dropped: 'self.desires.statuses.dropped',
  expired: 'self.desires.statuses.expired',
};

/** 心愿：新增、进行中、满足、放弃；列表按强度倒序 */
export function SelfDesireList() {
  const { t } = useI18n();
  const toast = useToast();
  const { data, isLoading } = useSelfDesires();
  const { addDesire, patchDesire } = useSelfMutations();
  const [content, setContent] = React.useState('');
  const [kind, setKind] = React.useState<SelfDesireKind>('want');
  const [expanded, setExpanded] = React.useState(false);

  const add = async () => {
    const text = content.trim();
    if (!text) return;
    try {
      await addDesire.mutateAsync({ kind, content: text.slice(0, 60) });
      setContent('');
      toast.success(t('self.desires.added'));
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const transition = async (desire: SelfDesire, status: 'pursuing' | 'satisfied' | 'dropped') => {
    try {
      await patchDesire.mutateAsync({ id: desire.id, status });
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const desires = data?.desires ?? [];
  const visible = expanded ? desires : desires.slice(0, 3);

  return (
    <div className="space-y-3 rounded-lg border bg-ui-control/40 p-3" data-testid="self-desire-list">
      <p className="text-sm font-medium">{t('self.desires.title')}</p>
      <div className="flex flex-wrap gap-2">
        <select
          value={kind}
          data-testid="self-desire-kind"
          className="rounded-lg border bg-ui-control px-2 py-1.5 text-xs"
          onChange={(event) => setKind(event.target.value as SelfDesireKind)}
        >
          {(Object.keys(KIND_KEYS) as SelfDesireKind[]).map((item) => (
            <option key={item} value={item}>
              {t(KIND_KEYS[item])}
            </option>
          ))}
        </select>
        <input
          value={content}
          maxLength={60}
          data-testid="self-desire-input"
          placeholder={t('self.desires.placeholder')}
          className="min-w-0 flex-1 rounded-lg border bg-ui-control px-2 py-1.5 text-sm"
          onChange={(event) => setContent(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void add();
          }}
        />
        <Button
          type="button"
          size="sm"
          data-testid="self-desire-add"
          disabled={addDesire.isPending || !content.trim()}
          onClick={() => void add()}
        >
          {t('self.desires.add')}
        </Button>
      </div>

      {isLoading ? null : desires.length === 0 ? (
        <EmptyState title={t('self.desires.empty')} description={t('self.desires.placeholder')} />
      ) : (
        <ul className="max-h-72 space-y-2 overflow-y-auto">
          {visible.map((desire) => (
            <li
              key={desire.id}
              className="space-y-1 rounded-lg border bg-ui-card p-2 text-sm"
              data-testid="self-desire-row"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="rounded bg-muted px-1.5 py-0.5">{t(KIND_KEYS[desire.kind])}</span>
                <span>{t(STATUS_KEYS[desire.status])}</span>
                <span>
                  {t('self.desires.intensity')} {desire.intensity.toFixed(2)}
                </span>
              </div>
              <p className="whitespace-pre-wrap">{desire.content}</p>
              {desire.status !== 'satisfied' && desire.status !== 'dropped' && (
                <div className="flex flex-wrap gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid="self-desire-pursue"
                    disabled={patchDesire.isPending}
                    onClick={() => void transition(desire, 'pursuing')}
                  >
                    {t('self.desires.pursue')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="self-desire-satisfy"
                    disabled={patchDesire.isPending}
                    onClick={() => void transition(desire, 'satisfied')}
                  >
                    {t('self.desires.satisfy')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid="self-desire-drop"
                    disabled={patchDesire.isPending}
                    onClick={() => void transition(desire, 'dropped')}
                  >
                    {t('self.desires.drop')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {desires.length > 3 && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          data-testid="self-desire-expand"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? t('self.desires.collapse')
            : t('self.desires.expand', { count: desires.length })}
        </Button>
      )}
    </div>
  );
}
