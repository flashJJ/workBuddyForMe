'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';

/**
 * v7.11 Task 5：窗口边缘视觉附着说明。
 * 该能力默认不主动寻窗，只由用户显式拖拽触发，因此这里只做边界/暂停/隐私口径说明，不新增开关。
 */
export function PetWindowEdgeSettings() {
  const { t } = useI18n();
  return (
    <div className="mt-3 space-y-2 border-t pt-3" data-testid="pet-window-edge-section">
      <p className="text-sm font-medium">{t('voiceWindowEdge.title')}</p>
      <p className="text-xs text-muted-foreground">{t('voiceWindowEdge.hint')}</p>
      <p className="text-xs text-muted-foreground">{t('voiceWindowEdge.scopeNote')}</p>
      <p className="text-xs text-muted-foreground">{t('voiceWindowEdge.boundaryNote')}</p>
      <p className="text-xs text-muted-foreground">{t('voiceWindowEdge.pauseNote')}</p>
    </div>
  );
}
