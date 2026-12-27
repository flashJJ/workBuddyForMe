'use client';

import * as React from 'react';

const LIGHT = { color: '#f4f6fb', symbolColor: '#3f4756', height: 32 };
const DARK = { color: '#14161c', symbolColor: '#e5e7eb', height: 32 };

interface ChromeBridge {
  setTitleBarOverlay?: (options: { color: string; symbolColor: string; height?: number }) => void;
  setNativeTheme?: (mode: 'light' | 'dark') => void;
}

function getChromeBridge(): ChromeBridge | null {
  if (typeof window === 'undefined') return null;
  const holder = window as unknown as {
    wbfm?: { appWindow?: { setTitleBarOverlay?: ChromeBridge['setTitleBarOverlay'] } };
  };
  return holder.wbfm?.appWindow ?? null;
}

/**
 * 真机修复：Electron 主窗顶部栏融入应用主题。
 * Windows 原生深色标题栏与浅色玻璃内容割裂 → 主窗用 titleBarStyle:'hidden' + overlay，
 * 这里提供可拖动标题条，并按明暗主题同步 overlay 配色与 nativeTheme（舞台标准窗标题栏也跟随）。
 * 纯 Web/测试环境无对应桥方法时不渲染，保持原布局。
 */
export function AppTitleBar({ label = 'WorkBuddyForMe' }: { label?: string }) {
  const [desktop, setDesktop] = React.useState(false);
  const [dark, setDark] = React.useState(false);

  React.useEffect(() => {
    const bridge = getChromeBridge();
    if (!bridge?.setTitleBarOverlay) return;
    setDesktop(true);
    const apply = () => {
      const isDark = document.documentElement.classList.contains('dark');
      const palette = isDark ? DARK : LIGHT;
      setDark(isDark);
      try {
        bridge.setNativeTheme?.(isDark ? 'dark' : 'light');
        bridge.setTitleBarOverlay?.(palette);
      } catch {
        /* 桥调用失败不影响布局 */
      }
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  if (!desktop) return null;
  const palette = dark ? DARK : LIGHT;
  return (
    <div
      data-testid="app-titlebar"
      className="relative z-40 flex h-8 shrink-0 items-center px-3 text-[11px] font-medium tracking-wide select-none"
      style={{
        WebkitAppRegion: 'drag',
        background: palette.color,
        color: dark ? 'rgba(229, 231, 235, 0.72)' : 'rgba(63, 71, 86, 0.72)',
        borderBottom: dark ? '1px solid rgba(255,255,255,0.06)' : '1px solid rgba(148,163,184,0.18)',
      } as React.CSSProperties}
    >
      <span>{label}</span>
    </div>
  );
}
