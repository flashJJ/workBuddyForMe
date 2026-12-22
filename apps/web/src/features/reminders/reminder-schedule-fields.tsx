'use client';

import type { MessageKey } from '@wbfm/shared/i18n';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useI18n } from '@/lib/i18n/use-i18n';
import { WEEKDAY_ORDER } from './schedule-format';
import type { ReminderFormState, ReminderKind } from './reminder-form-state';

const KINDS: ReadonlyArray<{ id: ReminderKind; labelKey: MessageKey }> = [
  { id: 'once', labelKey: 'reminders.kindOnce' },
  { id: 'daily', labelKey: 'reminders.kindDaily' },
  { id: 'weekly', labelKey: 'reminders.kindWeekly' },
];

interface Props {
  form: ReminderFormState;
  /** 编辑既有提醒时锁定任务类型（不可切换 reminder / agent_task） */
  locked: boolean;
  onUpdate: (patch: Partial<ReminderFormState>) => void;
}

/** 提醒调度字段：任务类型、重复周期、时间/星期/日期 */
export function ReminderScheduleFields({ form, locked, onUpdate }: Props) {
  const { t } = useI18n();
  return (
    <>
      <div className="space-y-1">
        <span className="text-sm font-medium">{t('reminders.taskTypeLabel')}</span>
        <div className="flex gap-1.5" role="radiogroup">
          {(
            [
              { id: 'reminder', labelKey: 'reminders.taskTypeReminder' },
              { id: 'agent_task', labelKey: 'reminders.taskTypeAgent' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={form.mode === item.id}
              disabled={locked}
              data-testid={`reminder-type-${item.id}`}
              onClick={() => onUpdate({ mode: item.id })}
              className={`rounded-md border px-2.5 py-1 text-xs disabled:opacity-60 ${
                form.mode === item.id
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted'
              }`}
            >
              {t(item.labelKey)}
            </button>
          ))}
        </div>
        {locked && (
          <p className="text-[11px] text-muted-foreground">{t('reminders.taskTypeLocked')}</p>
        )}
      </div>

      <div className="space-y-1">
        <span className="text-sm font-medium">{t('reminders.repeatLabel')}</span>
        <div className="flex gap-1.5" role="radiogroup">
          {KINDS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={form.kind === item.id}
              data-testid={`reminder-kind-${item.id}`}
              onClick={() => onUpdate({ kind: item.id })}
              className={`rounded-md border px-2.5 py-1 text-xs ${
                form.kind === item.id
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted'
              }`}
            >
              {t(item.labelKey)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex gap-2">
        <label className="space-y-1">
          <span className="text-sm font-medium">{t('reminders.timeLabel')}</span>
          <input
            type="time"
            value={form.time}
            required
            data-testid="reminder-time"
            onChange={(e) => onUpdate({ time: e.target.value })}
            className="block rounded-md border bg-ui-control px-2 py-1.5 text-sm"
          />
        </label>
        {form.kind === 'weekly' && (
          <label className="space-y-1">
            <span className="text-sm font-medium">{t('reminders.weekdayLabel')}</span>
            <SimpleSelect
              value={String(form.weekday)}
              data-testid="reminder-weekday"
              onValueChange={(v) => onUpdate({ weekday: Number(v) })}
              className="block rounded-md border bg-ui-control px-2 py-1.5 text-sm"
            >
              {WEEKDAY_ORDER.map((day) => (
                <option key={day} value={day}>
                  {t(`reminders.weekdayShort${day}` as MessageKey)}
                </option>
              ))}
            </SimpleSelect>
          </label>
        )}
        {form.kind === 'once' && (
          <label className="space-y-1">
            <span className="text-sm font-medium">{t('reminders.dateLabel')}</span>
            <input
              type="date"
              value={form.atDate}
              required
              data-testid="reminder-date"
              onChange={(e) => onUpdate({ atDate: e.target.value })}
              className="block rounded-md border bg-ui-control px-2 py-1.5 text-sm"
            />
          </label>
        )}
      </div>
    </>
  );
}
