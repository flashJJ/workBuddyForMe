'use client';

import type { MouseEvent } from 'react';
import type { CapabilityKind } from '@wbfm/shared/schemas';
import { CAPABILITY_SUPPORTED_KINDS } from '@wbfm/shared/schemas';
import { API } from '@/lib/api/endpoints';
import { useI18n } from '@/lib/i18n/use-i18n';

export interface CapabilitySampleActionsProps {
  sampleKind: CapabilityKind;
  downloadingSample: boolean;
  onSampleKindChange: (kind: CapabilityKind) => void;
  onDownload: (event: MouseEvent<HTMLAnchorElement>) => void;
}

/** 示例包下载区：类型选择 + 带令牌下载链接 */
export function CapabilitySampleActions({
  sampleKind,
  downloadingSample,
  onSampleKindChange,
  onDownload,
}: CapabilitySampleActionsProps) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
    <select
      className="h-9 rounded-md border bg-ui-control px-2 text-sm"
      data-testid="capability-sample-kind"
      aria-label={t('capabilities.sample')}
      value={sampleKind}
      onChange={(event) => onSampleKindChange(event.target.value as CapabilityKind)}
    >
      {CAPABILITY_SUPPORTED_KINDS.map((kind) => (
        <option key={kind} value={kind}>
          {t(`capabilities.kind.${kind}`)}
        </option>
      ))}
    </select>
    <a
      href={`${API.capabilitySample}?kind=${sampleKind}`}
      data-testid="capability-sample-link"
      aria-disabled={downloadingSample}
      onClick={(event) => void onDownload(event)}
      className={`inline-flex h-9 items-center rounded-md border px-3 text-sm hover:bg-muted ${
        downloadingSample ? 'pointer-events-none opacity-60' : ''
      }`}
    >
      {t('capabilities.sample')}
    </a>
    </div>
  );
}

export function CapabilityKindFilter({
  kindFilter,
  onChange,
}: {
  kindFilter: 'all' | CapabilityKind;
  onChange: (kind: 'all' | CapabilityKind) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="capability-kind-filter">
    {(['all', ...CAPABILITY_SUPPORTED_KINDS] as const).map((kind) => (
      <button
        key={kind}
        type="button"
        data-testid={`capability-kind-filter-${kind}`}
        aria-pressed={kindFilter === kind}
        onClick={() => onChange(kind)}
        className={`rounded-md border px-2.5 py-1 text-xs ${
          kindFilter === kind
            ? 'border-primary bg-primary/10 text-primary'
            : 'text-muted-foreground hover:bg-muted'
        }`}
      >
        {kind === 'all' ? t('capabilities.filterAll') : t(`capabilities.kind.${kind}`)}
      </button>
    ))}
    </div>
  );
}
