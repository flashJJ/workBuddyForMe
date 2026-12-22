'use client';

import * as React from 'react';
import { resolveSettingsHash } from '@/lib/settings/catalog';

export interface SettingsDeepLinkInput {
  setActiveHash: (hash: string) => void;
  setModeOverride: (mode: 'advanced') => void;
  setQuery: (query: string) => void;
  setHighlight: (id: string | null) => void;
  rememberPanel: (id: string) => void;
}

/** 深链定位：首帧与 hashchange 滚动并短暂高亮（批次 21 从 settings-page.tsx 外提，守 260 行预警） */
export function useSettingsDeepLink({
  setActiveHash,
  setModeOverride,
  setQuery,
  setHighlight,
  rememberPanel,
}: SettingsDeepLinkInput): void {
  React.useEffect(() => {
    let highlightTimer: ReturnType<typeof setTimeout> | undefined;
    let scrollTimer: ReturnType<typeof setTimeout> | undefined;
    const focusHash = () => {
      const hash = decodeURIComponent(window.location.hash.replace(/^#/, ''));
      setActiveHash(hash);
      if (!hash) return;
      // 深链指向旧面板/分组：自动切到高级视图，保证 #panel-* / #setting-* 永远可达
      if (hash.startsWith('panel-') || hash.startsWith('setting-')) setModeOverride('advanced');
      // 搜索过滤可能隐藏目标面板，先清空再滚动
      setQuery('');
      if (scrollTimer) clearTimeout(scrollTimer);
      const startedAt = Date.now();
      const targetId = resolveSettingsHash(hash).targetId;
      const locate = () => {
        const target = document.getElementById(targetId);
        if (!target) {
          if (Date.now() - startedAt < 1000) scrollTimer = setTimeout(locate, 16);
          return;
        }
        if (targetId.startsWith('panel-')) rememberPanel(targetId.slice('panel-'.length));
        // 直接 hash 可能跨越十几个重型面板：即时定位，避免长距离 smooth 动画被布局更新拖住。
        target.scrollIntoView({ block: 'start', behavior: 'auto' });
        setHighlight(targetId);
        if (highlightTimer) clearTimeout(highlightTimer);
        highlightTimer = setTimeout(() => setHighlight(null), 2400);
      };
      scrollTimer = setTimeout(locate, 0);
    };
    const raf = requestAnimationFrame(focusHash);
    window.addEventListener('hashchange', focusHash);
    return () => {
      cancelAnimationFrame(raf);
      if (highlightTimer) clearTimeout(highlightTimer);
      if (scrollTimer) clearTimeout(scrollTimer);
      window.removeEventListener('hashchange', focusHash);
    };
  }, [rememberPanel, setActiveHash, setModeOverride, setQuery, setHighlight]);
}
