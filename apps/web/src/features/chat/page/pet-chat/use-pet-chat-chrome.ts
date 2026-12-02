'use client';

import * as React from 'react';

/**
 * v6.3 M4：私聊模式隐藏全局导航，让主窗只剩「和她说」。
 * 用 html 属性 + 全局 CSS 控制，退出/卸载时自动恢复。
 */
export function usePetChatChrome(enabled: boolean): void {
  React.useEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    root.dataset.petChat = '1';
    return () => {
      delete root.dataset.petChat;
    };
  }, [enabled]);
}
