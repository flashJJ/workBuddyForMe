'use client';

import * as React from 'react';

/**
 * v6.3 M4：私聊模式隐藏全局导航，让主窗只剩「和她说」。
 * v6.4 M3：传入 'window' 表示独立窗形态（蒙层从最左侧铺满）。
 * 用 html 属性 + 全局 CSS 控制，退出/卸载时自动恢复。
 */
export function usePetChatChrome(mode: boolean | 'window'): void {
  React.useEffect(() => {
    if (!mode) return;
    const root = document.documentElement;
    root.dataset.petChat = mode === 'window' ? 'window' : '1';
    return () => {
      delete root.dataset.petChat;
    };
  }, [mode]);
}
