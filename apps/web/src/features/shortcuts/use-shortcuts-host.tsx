'use client';

import * as React from 'react';
import { useShortcutBindings } from '@/lib/shortcuts/use-shortcut-bindings';
import { matchesShortcutAction } from '@/lib/shortcuts/window-shortcuts';
import { ShortcutsOverlay } from './shortcuts-overlay';

/**
 * 快捷键浮层容器（v1.2 M5）：
 * - window keydown Ctrl+/（Web 与 Electron 窗口聚焦时；UX-06 起不再注册为系统级全局热键）
 * 供命令面板式的非 React 触发（About 面板按钮）通过 window CustomEvent 打开：
 *   window.dispatchEvent(new CustomEvent('shortcuts:open'))
 */
export const SHORTCUTS_OPEN_EVENT = 'shortcuts:open';

export function ShortcutsHost() {
  const [open, setOpen] = React.useState(false);
  const bindings = useShortcutBindings();

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcutAction(e, 'shortcutsOverlay', bindings)) {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    const onOpenEvent = () => setOpen(true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(SHORTCUTS_OPEN_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(SHORTCUTS_OPEN_EVENT, onOpenEvent);
    };
  }, [bindings]);

  return <ShortcutsOverlay open={open} onOpenChange={setOpen} />;
}

/** 非容器组件（About 面板按钮等）命令式打开快捷键浮层 */
export function openShortcutsOverlay(): void {
  window.dispatchEvent(new CustomEvent(SHORTCUTS_OPEN_EVENT));
}
