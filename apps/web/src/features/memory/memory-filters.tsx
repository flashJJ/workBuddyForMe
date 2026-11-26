'use client';

import type { MemoryKind, MemoryStatus, MemoryVerificationStatus } from '@wbfm/shared/types';
import { Input } from '@/components/ui/input';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  MEMORY_KIND_OPTIONS,
  MEMORY_STATUS_LABELS,
  MEMORY_VERIFICATION_OPTIONS,
} from './memory-labels';

export type MemoryStatusFilter = '' | MemoryStatus;

export interface MemoryFiltersProps {
  search: string;
  onSearch: (value: string) => void;
  kind: '' | MemoryKind;
  onKind: (value: '' | MemoryKind) => void;
  status: MemoryStatusFilter;
  onStatus: (value: MemoryStatusFilter) => void;
  verification: '' | MemoryVerificationStatus;
  onVerification: (value: '' | MemoryVerificationStatus) => void;
  from: string;
  onFrom: (value: string) => void;
  to: string;
  onTo: (value: string) => void;
}

/** v5.4：从面板外迁的筛选栏（搜索/类别/状态/验证状态/时间线） */
export function MemoryFilters({
  search,
  onSearch,
  kind,
  onKind,
  status,
  onStatus,
  verification,
  onVerification,
  from,
  onFrom,
  to,
  onTo,
}: MemoryFiltersProps) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-2">
      <Input
        aria-label={t('memory.searchAria')}
        placeholder={t('memory.searchPlaceholder')}
        value={search}
        className="h-9 max-w-xs"
        onChange={(e) => onSearch(e.target.value)}
      />
      <SimpleSelect
        aria-label={t('memory.kindFilterAria')}
        className="h-9 w-28"
        value={kind}
        onValueChange={(v) => onKind(v as '' | MemoryKind)}
      >
        <option value="">{t('memory.kindFilterAll')}</option>
        {MEMORY_KIND_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {t(option.labelKey)}
          </option>
        ))}
      </SimpleSelect>
      <SimpleSelect
        aria-label={t('memory.statusFilterAria')}
        className="h-9 w-28"
        value={status}
        onValueChange={(v) => onStatus(v as MemoryStatusFilter)}
      >
        <option value="">{t('memory.statusFilterAll')}</option>
        <option value="active">{t(MEMORY_STATUS_LABELS.active)}</option>
        <option value="archived">{t(MEMORY_STATUS_LABELS.archived)}</option>
      </SimpleSelect>
      <SimpleSelect
        aria-label={t('memory.verificationFilterAria')}
        className="h-9 w-32"
        value={verification}
        onValueChange={(v) => onVerification(v as '' | MemoryVerificationStatus)}
      >
        <option value="">{t('memory.verificationFilterAll')}</option>
        {MEMORY_VERIFICATION_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {t(option.labelKey)}
          </option>
        ))}
      </SimpleSelect>
      <Input
        aria-label={t('memory.fromAria')}
        type="date"
        className="h-9 w-40"
        value={from}
        max={to || undefined}
        onChange={(e) => onFrom(e.target.value)}
      />
      <Input
        aria-label={t('memory.toAria')}
        type="date"
        className="h-9 w-40"
        value={to}
        min={from || undefined}
        onChange={(e) => onTo(e.target.value)}
      />
    </div>
  );
}
