'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useTheme } from '@/components/theme/theme-provider';
import { eventMatchesShortcutBinding } from '@/lib/shortcuts/shortcut-bindings';
import { useShortcutBindings } from '@/lib/shortcuts/use-shortcut-bindings';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * 全局动作快捷键宿主（2027-01-02）：任意工作台页面可用
 * `Alt+Shift+A` 打开审批中心、`Alt+Shift+S` 打开设置、`Alt+Shift+T` 切换主题；
 * 三项均可在快捷键浮层内改键（默认值见 DEFAULT_SHORTCUT_BINDINGS）。
 * 输入框/可编辑元素聚焦、对话框打开或事件已处理时忽略。
 */
export function GlobalActionsHost() {
  const router = useRouter();
  const { toggleTheme } = useTheme();
  const bindings = useShortcutBindings();

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (eventMatchesShortcutBinding(event, bindings.openApprovals)) {
        event.preventDefault();
        router.push('/approvals');
        return;
      }
      if (eventMatchesShortcutBinding(event, bindings.openSettings)) {
        event.preventDefault();
        router.push('/settings');
        return;
      }
      if (eventMatchesShortcutBinding(event, bindings.toggleTheme)) {
        event.preventDefault();
        toggleTheme();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bindings, router, toggleTheme]);

  return null;
}
