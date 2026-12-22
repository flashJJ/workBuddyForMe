'use client';

import { Bell, Pencil, Play, RotateCcw, X } from 'lucide-react';
import type { MeetingActionItemUpdateInput } from '@wbfm/shared/schemas';
import type { MeetingActionItemRecord } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

export interface MeetingActionItemMember {
  id: string;
  name: string;
  missing?: boolean;
}

export function toLocalInput(iso: string | null): string {
if (!iso) return '';
const date = new Date(iso);
if (Number.isNaN(date.getTime())) return '';
const pad = (value: number) => String(value).padStart(2, '0');
return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ownerValue(item: MeetingActionItemRecord, youLabel: string): string {
if (item.ownerMemberId) return item.ownerMemberId;
return item.ownerLabel === youLabel ? '__user__' : '';
}

export interface MeetingActionItemActionsProps {
  item: MeetingActionItemRecord;
  busy: boolean;
  cancelled: boolean;
  onEdit: () => void;
  onToReminder: () => void;
  onRequestRunFlow: (itemId: string) => void;
  onSetStatus: (status: MeetingActionItemUpdateInput['status']) => void;
}

/** 行动项行内操作按钮（编辑/转提醒/运行流程/恢复或取消） */
export function MeetingActionItemActions({
  item,
  busy,
  cancelled,
  onEdit,
  onToReminder,
  onRequestRunFlow,
  onSetStatus,
}: MeetingActionItemActionsProps) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap justify-end gap-1">
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        title={t('meeting.conclusion.editItem')}
        aria-label={t('meeting.conclusion.editItem')}
        onClick={onEdit}
      >
        <Pencil className="h-3.5 w-3.5" />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy || !item.dueAt || Boolean(item.linkedReminderId)}
        title={item.dueAt ? t('meeting.conclusion.toReminder') : t('meeting.conclusion.noDue')}
        aria-label={t('meeting.conclusion.toReminder')}
        onClick={onToReminder}
      >
        <Bell className="h-3.5 w-3.5" />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy || Boolean(item.linkedFlowRunId)}
        title={t('meeting.conclusion.runFlow')}
        aria-label={t('meeting.conclusion.runFlow')}
        onClick={() => onRequestRunFlow(item.id)}
      >
        <Play className="h-3.5 w-3.5" />
      </Button>
      {cancelled ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          title={t('meeting.conclusion.restoreItem')}
          aria-label={t('meeting.conclusion.restoreItem')}
          onClick={() => onSetStatus('open')}
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </Button>
      ) : (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          title={t('meeting.conclusion.cancelItem')}
          aria-label={t('meeting.conclusion.cancelItem')}
          onClick={() => onSetStatus('cancelled')}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}
