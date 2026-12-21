'use client';

import * as React from 'react';
import { getPetBridge } from '../../pet-bridge';

/** 点击即暂缓窗移；征询卡打开期间持续 hold，关闭后短暂缓冲再让主管恢复漫步。 */
export function usePetRoamingHold(proposalOpen: boolean): () => void {
  const holdingRef = React.useRef(false);
  React.useEffect(() => {
    const bridge = getPetBridge();
    if (!bridge?.holdRoaming) return;
    if (proposalOpen) {
      holdingRef.current = true;
      bridge.holdRoaming(20_000);
    } else if (holdingRef.current) {
      holdingRef.current = false;
      bridge.holdRoaming(1_200);
    }
  }, [proposalOpen]);
  return React.useCallback(() => {
    holdingRef.current = true;
    getPetBridge()?.holdRoaming?.(15_000);
  }, []);
}
