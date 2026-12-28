'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import type { MessageKey } from '@wbfm/shared/i18n';
import type { ObservationRuntimeStatus } from '@wbfm/shared/schemas';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  status: ObservationRuntimeStatus;
  cloudAuthorized: boolean;
  screenshotAuthorized: boolean;
  onPause?: () => void;
  onClear?: () => void;
}

const PERMISSION_KEYS: Record<ObservationRuntimeStatus['permission'], MessageKey> = {
  granted: 'voiceObservation.permissionGranted',
  denied: 'voiceObservation.permissionDenied',
  unknown: 'voiceObservation.permissionUnknown',
};

function modelHintKey(
  status: ObservationRuntimeStatus,
  cloudAuthorized: boolean,
  screenshotAuthorized: boolean,
): MessageKey {
  if (status.model.provider === 'none') return 'voiceObservation.modelStatusNone';
  if (status.model.provider === 'local') return 'voiceObservation.modelStatusLocal';
  if (!cloudAuthorized) return 'voiceObservation.modelStatusCloudBlocked';
  if (!screenshotAuthorized) return 'voiceObservation.cloudNeedsScreenshot';
  return 'voiceObservation.modelStatusCloud';
}

/** v7.67 M1：模型/权限状态、脱敏审计与暂停/清除入口（运行态回调由 M3 接入）。 */
export function ObservationStatusPanel({
  status,
  cloudAuthorized,
  screenshotAuthorized,
  onPause,
  onClear,
}: Props) {
  const { t } = useI18n();
  return (
    <div className="space-y-2 rounded-md border p-2.5" data-testid="pet-observation-runtime">
      <div className="space-y-0.5">
        <p className="text-xs font-medium">{t('voiceObservation.modelStatusLabel')}</p>
        <p className="text-xs text-muted-foreground" data-testid="pet-observation-model-status">
          {t(modelHintKey(status, cloudAuthorized, screenshotAuthorized))}
        </p>
        {status.model.modelName && (
          <p className="text-[11px] text-muted-foreground" data-testid="pet-observation-model-name">
            {status.model.providerName ? `${status.model.providerName} · ` : ''}
            {status.model.modelName}
          </p>
        )}
      </div>

      <div className="space-y-0.5">
        <p className="text-xs font-medium">{t('voiceObservation.permissionStatusLabel')}</p>
        <p className="text-xs text-muted-foreground" data-testid="pet-observation-permission-status">
          {t(PERMISSION_KEYS[status.permission])}
        </p>
      </div>

      <div className="space-y-1">
        <p className="text-xs font-medium">{t('voiceObservation.auditTitle')}</p>
        {status.audits.length === 0 ? (
          <p className="text-xs text-muted-foreground" data-testid="pet-observation-audit-empty">
            {t('voiceObservation.auditEmpty')}
          </p>
        ) : (
          <ul className="space-y-1" data-testid="pet-observation-audit-list">
            {status.audits.slice(-5).reverse().map((audit, index) => (
              <li
                key={`${audit.at}-${index}`}
                data-testid="pet-observation-audit-item"
                className="flex flex-wrap gap-x-1.5 text-[11px] text-muted-foreground"
              >
                <span>{audit.kind}</span>
                <span>{audit.allowed ? t('voiceObservation.auditAllowed') : t('voiceObservation.auditBlocked')}</span>
                <span>{audit.reason}</span>
                <span>{audit.result}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onPause}
          disabled={!onPause}
          data-testid="pet-observation-pause"
        >
          {t(status.paused ? 'voiceObservation.resumeButton' : 'voiceObservation.pauseButton')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onClear}
          disabled={!onClear}
          data-testid="pet-observation-clear"
        >
          {t('voiceObservation.clearButton')}
        </Button>
      </div>
      {(!onPause || !onClear) && (
        <p className="text-[11px] text-muted-foreground" data-testid="pet-observation-runtime-pending">
          {t('voiceObservation.runtimePendingNote')}
        </p>
      )}
    </div>
  );
}
