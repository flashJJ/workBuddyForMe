'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n/use-i18n';

export type ObservationConsentKind = 'screenshot' | 'cloud';

interface Props {
  kind: ObservationConsentKind | null;
  /** 云端授权且当前未开截图授权时，确认会一并开启截图（双锁）。 */
  includeScreenshot?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** v7.67 M1：首次开启截图/云端视觉的明确授权确认（不确认不写入偏好）。 */
export function ObservationConsentDialog({ kind, includeScreenshot = false, onConfirm, onCancel }: Props) {
  const { t } = useI18n();
  const isCloud = kind === 'cloud';
  return (
    <Dialog open={kind !== null} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent className="max-w-md" data-testid="pet-observation-consent-dialog">
        <DialogHeader>
          <DialogTitle>
            {t(isCloud ? 'voiceObservation.consentTitleCloud' : 'voiceObservation.consentTitleScreenshot')}
          </DialogTitle>
          <DialogDescription>
            {t(isCloud ? 'voiceObservation.consentBodyCloud' : 'voiceObservation.consentBodyScreenshot')}
          </DialogDescription>
        </DialogHeader>
        {isCloud && includeScreenshot && (
          <p className="text-xs text-muted-foreground" data-testid="pet-observation-consent-extra">
            {t('voiceObservation.consentCloudAlsoScreenshot')}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            data-testid="pet-observation-consent-cancel"
          >
            {t('voiceObservation.consentCancel')}
          </Button>
          <Button type="button" onClick={onConfirm} data-testid="pet-observation-consent-confirm">
            {t('voiceObservation.consentConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
