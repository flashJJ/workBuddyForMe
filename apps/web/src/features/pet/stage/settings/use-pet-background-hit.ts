'use client';

import * as React from 'react';
import { useBackground } from '@/features/background';
import type { WbfmPetBridge } from '@wbfm/shared/pet';
import { petBackgroundHitRect, reportPetUiRect } from '../hit-proxy';
import type { PetStageRect } from '../content-box';

/**
 * B-65：桌宠有背景时整张画框都是可见区域，需整体并入命中区。
 * 否则点在角色上方的背景空白处会被当成透明区，点击穿透到桌面。
 * 真机修复：画框收进伪窗口矩形（小于真实 Electron 窗），命中区跟随伪窗口而不是整窗。
 */
export function usePetBackgroundHit(bridge: WbfmPetBridge | null, rect?: PetStageRect | null): void {
  const view = useBackground('pet');
  const framed = view.resolved.kind !== 'none';
  const rectX = rect?.x ?? 0;
  const rectY = rect?.y ?? 0;
  const rectW = rect?.width ?? 0;
  const rectH = rect?.height ?? 0;

  React.useEffect(() => {
    if (!framed || !(rectW > 1) || !(rectH > 1)) {
      if (framed) reportPetUiRect('pet-background', null, bridge);
      return;
    }
    const report = () =>
      reportPetUiRect(
        'pet-background',
        petBackgroundHitRect({ width: rectW, height: rectH }, 1, { x: rectX, y: rectY }),
        bridge,
      );
    report();
    window.addEventListener('resize', report);
    return () => {
      window.removeEventListener('resize', report);
      reportPetUiRect('pet-background', null, bridge);
    };
  }, [framed, bridge, rectX, rectY, rectW, rectH]);
}
