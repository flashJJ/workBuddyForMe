'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { formatBindingHint } from '@/lib/shortcuts/shortcut-bindings';
import { useShortcutBindings } from '@/lib/shortcuts/use-shortcut-bindings';
import { matchesShortcutAction } from '@/lib/shortcuts/window-shortcuts';
import { GLOBAL_SEARCH_EVENT } from '@/features/global-search';
import { SHORTCUTS_OPEN_EVENT } from '@/features/shortcuts';
import { CommandPalette } from './command-palette';

/**
 * 命令面板容器组件（M5）：
 * - 管理 open 状态
 * - 监听 window keydown Ctrl+K（窗口聚焦时切换；UX-06 起不再注册为系统级全局热键）
 * - 提供 navigate 给命令执行用
 */
export function CommandPaletteHost() {
  const router = useRouter();
  const toast = useToast();
  const { t } = useI18n();
  const bindings = useShortcutBindings();
  const [open, setOpen] = React.useState(false);

  // v4.17：首次使用提示一次 Ctrl+K，避免快捷键只存在于文档
  React.useEffect(() => {
    const KEY = 'wbfm.commandPalette.hinted';
    try {
      if (window.localStorage.getItem(KEY)) return;
      window.localStorage.setItem(KEY, '1');
    } catch {
      return;
    }
    const isMac = navigator.platform.toLowerCase().includes('mac');
    const timer = setTimeout(
      () =>
        toast.info(
          t('commandPalette.firstUseHint', {
            shortcut: formatBindingHint(bindings.commandPalette, isMac),
          }),
        ),
      1200,
    );
    return () => clearTimeout(timer);
  }, [toast, t, bindings.commandPalette]);

  const navigate = React.useCallback(
    (href: string) => {
      setOpen(false);
      router.push(href);
    },
    [router],
  );

  // window 键盘监听（Web 模式 + Electron 窗口聚焦时）
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcutAction(e, 'commandPalette', bindings)) {
        e.preventDefault();
        setOpen((prev) => !prev);
        return;
      }
      // 面板打开时按「全局检索 / 快捷键浮层」快捷键：先收起面板，让 z-51 的浮层真正可见。
      if (
        matchesShortcutAction(e, 'shortcutsOverlay', bindings) ||
        matchesShortcutAction(e, 'globalSearch', bindings)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bindings]);

  // 快捷键浮层 / 全局检索打开时收起面板：两者均为 z-51，低于命令面板 z-70，
  // 不收起会“打开但看不见”（面板内命令执行已由 CommandPalette.run 统一关闭）。
  React.useEffect(() => {
    const closeForOtherOverlay = () => setOpen(false);
    window.addEventListener(SHORTCUTS_OPEN_EVENT, closeForOtherOverlay);
    window.addEventListener(GLOBAL_SEARCH_EVENT, closeForOtherOverlay);
    return () => {
      window.removeEventListener(SHORTCUTS_OPEN_EVENT, closeForOtherOverlay);
      window.removeEventListener(GLOBAL_SEARCH_EVENT, closeForOtherOverlay);
    };
  }, []);

  return <CommandPalette open={open} onOpenChange={setOpen} navigate={navigate} />;
}
