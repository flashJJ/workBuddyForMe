'use client';

import type { SelfDateKind, SelfDateView } from '@wbfm/shared/types';
import { useI18n } from '@/lib/i18n/use-i18n';

const KINDS: SelfDateKind[] = ['birthday', 'anniversary', 'custom'];
const LEAD_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7];

export interface DateDraft {
  kind: SelfDateKind;
  title: string;
  month: string;
  day: string;
  year: string;
  leadDays: string;
}

export const EMPTY_DATE_DRAFT: DateDraft = {
  kind: 'custom',
  title: '',
  month: '',
  day: '',
  year: '',
  leadDays: '1',
};

export interface SelfDateBody {
  kind: SelfDateKind;
  title: string;
  month: number;
  day: number;
  year: number | null;
  leadDays: number;
}

export function toDateDraft(date: SelfDateView): DateDraft {
  return {
    kind: date.kind,
    title: date.title,
    month: String(date.month),
    day: String(date.day),
    year: date.year === null ? '' : String(date.year),
    leadDays: String(date.leadDays),
  };
}

export function toDateBody(draft: DateDraft): SelfDateBody {
  return {
    kind: draft.kind,
    title: draft.title.trim(),
    month: Number(draft.month),
    day: Number(draft.day),
    year: draft.year.trim() ? Number(draft.year) : null,
    leadDays: Number(draft.leadDays),
  };
}

export function isValidDateBody(body: SelfDateBody): boolean {
  const maxYear = new Date().getFullYear() + 1;
  return (
    Boolean(body.title.trim()) &&
    Number.isInteger(body.month) &&
    body.month >= 1 &&
    body.month <= 12 &&
    Number.isInteger(body.day) &&
    body.day >= 1 &&
    body.day <= 31 &&
    Number.isInteger(body.leadDays) &&
    body.leadDays >= 0 &&
    body.leadDays <= 7 &&
    (body.year === null || (Number.isInteger(body.year) && body.year >= 1900 && body.year <= maxYear))
  );
}

/** 日期表单字段：新增与编辑共用 */
export function SelfDateFields({
  value,
  onChange,
}: {
  value: DateDraft;
  onChange: (next: DateDraft) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select
        value={value.kind}
        className="rounded-lg border bg-ui-control px-1.5 py-1 text-xs"
        onChange={(event) => onChange({ ...value, kind: event.target.value as SelfDateKind })}
      >
        {KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {t(`self.dates.kinds.${kind}`)}
          </option>
        ))}
      </select>
      <input
        value={value.title}
        maxLength={40}
        placeholder={t('self.dates.placeholder')}
        className="min-w-0 flex-1 rounded-lg border bg-ui-control px-2 py-1 text-sm"
        onChange={(event) => onChange({ ...value, title: event.target.value })}
      />
      <input
        value={value.month}
        inputMode="numeric"
        placeholder={t('self.dates.month')}
        className="w-14 rounded-lg border bg-ui-control px-1.5 py-1 text-sm"
        onChange={(event) => onChange({ ...value, month: event.target.value })}
      />
      <input
        value={value.day}
        inputMode="numeric"
        placeholder={t('self.dates.day')}
        className="w-14 rounded-lg border bg-ui-control px-1.5 py-1 text-sm"
        onChange={(event) => onChange({ ...value, day: event.target.value })}
      />
      <input
        value={value.year}
        inputMode="numeric"
        placeholder={t('self.dates.year')}
        className="w-20 rounded-lg border bg-ui-control px-1.5 py-1 text-sm"
        onChange={(event) => onChange({ ...value, year: event.target.value })}
      />
      <select
        value={value.leadDays}
        className="rounded-lg border bg-ui-control px-1.5 py-1 text-xs"
        onChange={(event) => onChange({ ...value, leadDays: event.target.value })}
      >
        {LEAD_OPTIONS.map((days) => (
          <option key={days} value={days}>
            {t('self.dates.lead', { days })}
          </option>
        ))}
      </select>
    </div>
  );
}
