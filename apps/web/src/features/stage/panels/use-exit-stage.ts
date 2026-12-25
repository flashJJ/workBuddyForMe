'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { getStageBridge } from '../stage-view/stage-bridge';

/** v6.0 M5：退出舞台（桌面端关窗，网页端回聊天）；从 stage-root 拆出 */
export function useExitStage(): () => void {
  const router = useRouter();
  return React.useCallback(() => {
    const bridge = getStageBridge();
    if (bridge) void bridge.close();
    else router.push('/chat');
  }, [router]);
}
