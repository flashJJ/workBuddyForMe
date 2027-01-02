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

/** 打开事件 detail：`edit: true` 时浮层直接进入改键模式（命令面板「自定义快捷键」使用） */
export interface ShortcutsOpenDetail {
  edit?: boolean;
}

export function ShortcutsHost() {
  const [open, setOpen] = React.useState(false);
  // 递增令牌：每次带 edit:true 的打开都重新进入改键模式（含浮层已打开时的再次请求）
  const [editRequest, setEditRequest] = React.useState(0);
  const bindings = useShortcutBindings();

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcutAction(e, 'shortcutsOverlay', bindings)) {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    const onOpenEvent = (event: Event) => {
      const detail = (event as CustomEvent<ShortcutsOpenDetail | undefined>).detail;
      if (detail?.edit) setEditRequest((prev) => prev + 1);
      setOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(SHORTCUTS_OPEN_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(SHORTCUTS_OPEN_EVENT, onOpenEvent);
    };
  }, [bindings]);

  // 关闭后清空改键请求，避免下次用快捷键打开时仍停留在编辑模式
  React.useEffect(() => {
    if (!open) setEditRequest(0);
  }, [open]);

  return <ShortcutsOverlay open={open} onOpenChange={setOpen} editRequest={editRequest} />;
}

/**
 * 非容器组件（About 面板按钮、命令面板等）命令式打开快捷键浮层。
 * 传 `{ edit: true }` 直接进入改键模式。
 */
export function openShortcutsOverlay(options: { edit?: boolean } = {}): void {
  const detail: ShortcutsOpenDetail = { edit: Boolean(options.edit) };
  window.dispatchEvent(new CustomEvent<ShortcutsOpenDetail>(SHORTCUTS_OPEN_EVENT, { detail }));
}
