'use client';

import * as React from 'react';
import { CheckCircle2, CloudDownload, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useVoiceModelDownloads, useVoiceSettings } from '@/features/voice/runtime';
import { useCapabilityActions } from './use-capability-readiness';

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  return `${Math.round(bytes / 1024 / 1024)} MB`;
}

interface RowProps {
  label: string;
  ready: boolean;
  active: boolean;
  ratio: number;
  error: string | null;
}

function DownloadRow({ label, ready, active, ratio, error }: RowProps) {
  const { t } = useI18n();
  const percent = Math.round(ratio * 100);
  return (
    <div className="space-y-1" data-testid="offline-voice-row">
      <div className="flex items-center justify-between text-xs">
        <span>{label}</span>
        <span className="text-muted-foreground">
          {ready ? (
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-3 w-3" />
              {t('capabilityCenter.ui.offlineVoice.ready')}
            </span>
          ) : error ? (
            <span className="text-destructive" role="alert">
              {t('capabilityCenter.ui.offlineVoice.error', { message: error })}
            </span>
          ) : active ? (
            `${percent}%`
          ) : (
            '—'
          )}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded bg-muted" aria-hidden>
        <div
          className="h-full bg-primary transition-all"
          style={{ width: ready ? '100%' : `${percent}%` }}
        />
      </div>
    </div>
  );
}

/**
 * v7.14 离线语音包卡：准备 Melo TTS + ASR（约 400MB），就绪后一键切换本地引擎并启用。
 * 未就绪时朗读由运行时自动降级 Edge 在线音色兜底（见离线语音说明）。
 */
export function OfflineVoiceCard({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const { settings, modelStatus } = useVoiceSettings();
  const downloads = useVoiceModelDownloads();
  const { applyPack, pending } = useCapabilityActions();
  if (!settings || !modelStatus) return null;

  const OFFLINE_TTS_MODEL = 'melo' as const;
  const asrView = downloads.viewFor('asr');
  const ttsView = downloads.viewFor('tts', OFFLINE_TTS_MODEL);
  const ttsInfo = modelStatus.ttsModels?.find((item) => item.model === OFFLINE_TTS_MODEL);
  const totalBytes =
    (modelStatus.asrTotalBytes || asrView.bytesTotal) + (ttsInfo?.totalBytes || ttsView.bytesTotal);
  const doneBytes = asrView.bytesDone + ttsView.bytesDone;
  const ratio = totalBytes > 0 ? Math.min(1, doneBytes / totalBytes) : 0;
  const downloading = asrView.active || ttsView.active;
  const bothReady = asrView.ready && ttsView.ready;
  const localEnabled =
    settings.ttsEngine === 'sherpa_onnx' && settings.ttsEnabled && settings.asrEnabled;

  const startDownloads = () => {
    if (!asrView.ready) downloads.start('asr');
    if (!ttsView.ready) downloads.start('tts', OFFLINE_TTS_MODEL);
  };

  return (
    <div
      className={compact ? 'space-y-2 rounded-md border bg-ui-row p-3' : 'space-y-3 rounded-lg border bg-ui-card p-4'}
      data-testid="offline-voice-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <CloudDownload className="h-4 w-4" />
            {t('capabilityCenter.ui.offlineVoice.title')}
          </p>
          {!compact && (
            <p className="text-xs text-muted-foreground">
              {t('capabilityCenter.ui.offlineVoice.desc')}
            </p>
          )}
          <p className="text-[11px] text-muted-foreground">
            {t('capabilityCenter.ui.offlineVoice.size', { size: formatSize(totalBytes) })}
          </p>
        </div>
        {bothReady && localEnabled ? (
          <span
            className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-2 py-1 text-xs text-emerald-700 dark:text-emerald-300"
            data-testid="offline-voice-enabled"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {t('capabilityCenter.ui.offlineVoice.enabled')}
          </span>
        ) : bothReady ? (
          <Button
            type="button"
            size="sm"
            disabled={pending}
            data-testid="offline-voice-enable"
            onClick={() => void applyPack({ packId: 'offline-voice' })}
          >
            {t('capabilityCenter.ui.offlineVoice.enable')}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            disabled={pending || downloads.starting || downloading}
            data-testid="offline-voice-prepare"
            onClick={startDownloads}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            {downloading
              ? t('capabilityCenter.ui.offlineVoice.preparing', {
                  percent: Math.round(ratio * 100),
                })
              : t('capabilityCenter.ui.offlineVoice.prepare')}
          </Button>
        )}
      </div>

      {!bothReady && (
        <div className="space-y-2">
          <DownloadRow
            label={t('capabilityCenter.ui.offlineVoice.asr')}
            ready={asrView.ready}
            active={asrView.active}
            ratio={asrView.ratio}
            error={asrView.error}
          />
          <DownloadRow
            label={t('capabilityCenter.ui.offlineVoice.tts')}
            ready={ttsView.ready}
            active={ttsView.active}
            ratio={ttsView.ratio}
            error={ttsView.error}
          />
          <p className="text-[11px] text-muted-foreground">
            {t('capabilityCenter.ui.offlineVoice.edgeHint')} · {t('capabilityCenter.ui.offlineVoice.waitHint')}
          </p>
        </div>
      )}
    </div>
  );
}
