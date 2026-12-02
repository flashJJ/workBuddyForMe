'use client';

import * as React from 'react';
import type { WbfmPetChatWindowBridge } from '@wbfm/shared/pet';

/**
 * v6.4 M1：读取私聊窗桥。
 * SSR 与普通浏览器首屏为 null；挂载后再判定，避免服务端/客户端渲染不一致。
 */
export function usePetChatWindowBridge(): WbfmPetChatWindowBridge | null {
  const [bridge, setBridge] = React.useState<WbfmPetChatWindowBridge | null>(null);
  React.useEffect(() => {
    setBridge(typeof window === 'undefined' ? null : (window.wbfm?.petChatWindow ?? null));
  }, []);
  return bridge;
}
