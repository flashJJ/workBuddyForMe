'use client';

import * as React from 'react';
import type { SelfDateView } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfDateMutations, useSelfDates } from './use-self-temporal';
import {
  EMPTY_DATE_DRAFT,
  SelfDateFields,
  isValidDateBody,
  toDateBody,
  toDateDraft,
  type DateDraft,
} from './self-date-form';

/** v5.10「她记得的日子」：添加、启停、编辑与删除 */
export function SelfDateList({ initiativeEnabled }: { initiativeEnabled: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, isLoading } = useSelfDates();
  const { addDate, updateDate, deleteDate } = useSelfDateMutations();
  const [draft, setDraft] = React.useState<DateDraft>(EMPTY_DATE_DRAFT);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState<DateDraft>(EMPTY_DATE_DRAFT);

  const dates = data?.dates ?? [];

  const add = async () => {
    const body = toDateBody(draft);
    if (!isValidDateBody(body)) {
      toast.error(t('self.dates.invalid'));
      return;
    }
    try {
      await addDate.mutateAsync(body);
      setDraft(EMPTY_DATE_DRAFT);
      toast.success(t('self.dates.added'));
    } catch {
      toast.error(t('self.dates.failed'));
    }
  };

  const toggle = async (date: SelfDateView) => {
    try {
      await updateDate.mutateAsync({ id: date.id, enabled: !date.enabled });
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const startEdit = (date: SelfDateView) => {
    setEditingId(date.id);
    setEditDraft(toDateDraft(date));
  };

  const saveEdit = async (id: string) => {
    const body = toDateBody(editDraft);
    if (!isValidDateBody(body)) {
      toast.error(t('self.dates.invalid'));
      return;
    }
    try {
      await updateDate.mutateAsync({ id, ...body });
      setEditingId(null);
      toast.success(t('self.dates.saved'));
    } catch {
      toast.error(t('self.dates.failed'));
    }
  };

  const remove = async (date: SelfDateView) => {
    const ok = await confirm({
      title: t('self.dates.deleteTitle'),
      description: t('self.dates.deleteConfirm'),
      confirmText: t('self.dates.delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteDate.mutateAsync(date.id);
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  return (
    <div className="space-y-3 rounded-lg border bg-ui-control/40 p-3" data-testid="self-date-list">
      <p className="text-sm font-medium">{t('self.dates.title')}</p>
      {!initiativeEnabled ? (
        <p className="text-xs text-muted-foreground">{t('self.dates.reminderOff')}</p>
      ) : null}
      <div data-testid="self-date-add">
        <SelfDateFields value={draft} onChange={setDraft} />
      </div>
      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          data-testid="self-date-add-button"
          disabled={addDate.isPending || !draft.title.trim()}
          onClick={() => void add()}
        >
          {t('self.dates.add')}
        </Button>
      </div>

      {isLoading ? null : dates.length === 0 ? (
        <EmptyState title={t('self.dates.empty')} description={t('self.dates.emptyHint')} />
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto">
          {dates.map((date) => (
            <li
              key={date.id}
              className="space-y-1 rounded-lg border bg-ui-card p-2 text-sm"
              data-testid="self-date-row"
            >
              {editingId === date.id ? (
                <div className="space-y-2">
                  <SelfDateFields value={editDraft} onChange={setEditDraft} />
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      size="sm"
                      data-testid="self-date-save"
                      disabled={updateDate.isPending}
                      onClick={() => void saveEdit(date.id)}
                    >
                      {t('self.dates.save')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditingId(null)}
                    >
                      {t('self.dates.cancel')}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={date.enabled ? '' : 'text-muted-foreground line-through'}>
                      {date.title}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {t('self.dates.when', { month: date.month, day: date.day })}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{t(`self.dates.kinds.${date.kind}`)}</span>
                    <span>
                      {date.daysUntil === null
                        ? t('self.dates.disabled')
                        : date.daysUntil === 0
                          ? t('self.dates.today')
                          : t('self.dates.daysLeft', { days: date.daysUntil })}
                    </span>
                    {date.ordinal !== null ? (
                      <span>{t('self.dates.ordinal', { n: date.ordinal })}</span>
                    ) : null}
                    <span>{t('self.dates.leadLabel', { days: date.leadDays })}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid="self-date-toggle"
                      disabled={updateDate.isPending}
                      onClick={() => void toggle(date)}
                    >
                      {date.enabled ? t('self.dates.disable') : t('self.dates.enable')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      data-testid="self-date-edit"
                      onClick={() => startEdit(date)}
                    >
                      {t('self.dates.edit')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      data-testid="self-date-delete"
                      disabled={deleteDate.isPending}
                      onClick={() => void remove(date)}
                    >
                      {t('self.dates.delete')}
                    </Button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
