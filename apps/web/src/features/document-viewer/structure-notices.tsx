'use client';

import type { DocumentStructureView } from '@wbfm/core/services';
import { useI18n } from '@/lib/i18n/use-i18n';

/** 结构警告与质量提示条（从 document-viewer-dialog.tsx 拆出守行数门禁） */
export function StructureNotices({
  warnings,
  quality,
}: {
  warnings: string[];
  quality?: DocumentStructureView['quality'];
}) {
  const { t } = useI18n();
  return (
    <>
      {warnings.length > 0 && (
        <div
          className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
          data-testid="structure-warnings"
        >
          <p className="mb-1 font-medium">{t('documentViewer.warnings')}</p>
          <ul className="list-inside list-disc space-y-0.5">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      {quality?.unrebuildable ? (
        <p
          className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          data-testid="quality-unrebuildable"
        >
          {t('documentViewer.qualityUnrebuildable')}
        </p>
      ) : quality?.pendingReparse ? (
        <p
          className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
          data-testid="quality-pending-reparse"
        >
          {t('documentViewer.qualityPending')}
        </p>
      ) : null}
    </>
  );
}
