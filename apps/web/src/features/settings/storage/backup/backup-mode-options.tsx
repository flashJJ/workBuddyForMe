'use client';

import { useI18n } from '@/lib/i18n/use-i18n';
import type { BackupArchiveKind, BackupHistoryEntry } from '@wbfm/shared/backup';

export interface BackupModeOptionsProps {
  mode: BackupArchiveKind;
  exporting: boolean;
  incrementalAvailable: boolean;
  tail: BackupHistoryEntry | undefined;
  onModeChange: (mode: BackupArchiveKind) => void;
}

/** 导出模式单选 + 增量提示 + 链尾信息 */
export function BackupModeOptions({
  mode,
  exporting,
  incrementalAvailable,
  tail,
  onModeChange,
}: BackupModeOptionsProps) {
  const { t } = useI18n();
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="radio"
            name="backup-mode"
            className="h-4 w-4"
            checked={mode === 'full'}
            onChange={() => onModeChange('full')}
            disabled={exporting}
          />
          {t('settingsBackup.modeFull')}
        </label>
        <label
          className={
            incrementalAvailable
              ? 'flex cursor-pointer items-center gap-2'
              : 'flex cursor-not-allowed items-center gap-2 opacity-50'
          }
        >
          <input
            type="radio"
            name="backup-mode"
            className="h-4 w-4"
            checked={mode === 'incremental'}
            onChange={() => onModeChange('incremental')}
            disabled={exporting || !incrementalAvailable}
          />
          {t('settingsBackup.modeIncremental')}
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        {mode === 'incremental'
          ? t('settingsBackup.incrementalHint')
          : t('settingsBackup.fullHint')}
      </p>
      {tail && (
        <p className="text-xs text-muted-foreground">
          {t('settingsBackup.chainTail', {
            kind: t(
              tail.kind === 'full'
                ? 'settingsBackup.chain.full'
                : 'settingsBackup.chain.incremental',
            ),
            sequence: tail.sequence,
            time: new Date(tail.at).toLocaleString(),
          })}
        </p>
      )}
    </div>
  );
}
