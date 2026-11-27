'use client';

import * as React from 'react';
import { useVoiceSettings } from '@/features/voice';
import { getPetBridge } from '../../pet-bridge';

export interface PetComfort {
  scale: number;
  opacity: number;
  quiet: boolean;
}

/** v5.6：读取语音设置域的舒适参数并上报主进程（缩放/透明度/安静模式） */
export function usePetComfort(): PetComfort {
  const bridge = React.useMemo(() => getPetBridge(), []);
  const { settings } = useVoiceSettings();
  const scale = settings?.petScale ?? 1;
  const opacity = settings?.petOpacity ?? 1;
  const quiet = settings?.petQuietMode === true;

  React.useEffect(() => {
    if (!bridge) return;
    bridge.reportComfort({ scale, opacity, quiet });
  }, [bridge, scale, opacity, quiet]);

  return { scale, opacity, quiet };
}
