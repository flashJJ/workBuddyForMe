'use client';

import { Pencil, Play, Trash2 } from 'lucide-react';
import type { FlowScheduleLastStatus, FlowScheduleView } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { formatScheduleTime, scheduleLabel } from './schedule-helpers';

export interface ScheduleRowProps {
  schedule: FlowScheduleView;
  published: boolean;
  /** 正在新建或编辑时禁用行内开关与编辑 */
  editing: boolean;
  confirming: boolean;
  saving: boolean;
  runNowPending: boolean;
  removePending: boolean;
  statusText: (status: FlowScheduleLastStatus | null) => string;
  onToggle: (schedule: FlowScheduleView) => void;
  onRunNow: (schedule: FlowScheduleView) => void;
  onEdit: (schedule: FlowScheduleView) => void;
  onRemove: (schedule: FlowScheduleView) => void;
}

/** v4.26 定时任务行：启停开关、下次/上次运行与行内操作 */
export function ScheduleRow({
  schedule,
  published,
  editing,
  confirming,
  saving,
  runNowPending,
  removePending,
  statusText,
  onToggle,
  onRunNow,
  onEdit,
  onRemove,
}: ScheduleRowProps) {
  const { t } = useI18n();
  return (
    <div className="space-y-1 rounded border px-2 py-1.5 text-xs">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">{scheduleLabel(schedule)}</span>
        <code className="text-[11px] text-muted-foreground">{schedule.cron}</code>
        <span className="text-[11px] text-muted-foreground">{schedule.timezone}</span>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={schedule.enabled}
            disabled={!published || editing}
            onChange={() => onToggle(schedule)}
          />
          {t('flowEditor.schedule.enabled')}
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span>
          {schedule.enabled
            ? t('flowEditor.schedule.rowNextRun', {
                time: formatScheduleTime(schedule.nextRunAt, schedule.timezone),
              })
            : t('flowEditor.schedule.status.disabled')}
        </span>
        <span>
          {schedule.lastRunAt
            ? t('flowEditor.schedule.rowLastRun', {
                time: formatScheduleTime(schedule.lastRunAt, schedule.timezone),
                status: statusText(schedule.lastStatus),
              })
            : t('flowEditor.schedule.rowNever')}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2"
            title={t('flowEditor.schedule.runNow')}
            onClick={() => onRunNow(schedule)}
            disabled={!published || runNowPending}
          >
            <Play className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2"
            title={t('flowEditor.schedule.edit')}
            onClick={() => onEdit(schedule)}
            disabled={!published || saving}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2"
            onClick={() => onRemove(schedule)}
            disabled={removePending}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {confirming
              ? t('flowEditor.schedule.removeInlineConfirm')
              : t('flowEditor.schedule.remove')}
          </Button>
        </div>
      </div>
    </div>
  );
}
