'use client';

import * as React from 'react';
import { AppSidebar } from '@/components/layout/app-sidebar';
import { AppTitleBar } from '@/components/layout/app-titlebar';
import { SkipLink } from '@/components/layout/skip-link';
import { CommandPaletteHost } from '@/features/command-palette';
import { GlobalSearchHost } from '@/features/global-search';
import { ShortcutsHost } from '@/features/shortcuts';
import { SidebarShortcutsHost } from '@/components/layout/sidebar-shortcuts-host';
import { GlobalActionsHost } from '@/components/layout/global-actions-host';
import { OnboardingHost } from '@/features/onboarding';
import { ReadinessPill } from '@/features/capability-center';
import { ReunionSignalHost } from '@/features/avatar';
import { DeepLinkHost, PetChatWindowGuard, useAppWindowRole } from '@/features/navigation';
import { MusicMiniPlayer, MusicProvider } from '@/features/music';
import { MainBackground, MainBackgroundModeProvider, MainWorkspaceGlass } from '@/features/background';

/** 主工作区布局：侧边栏 + 内容区 + 命令面板（Ctrl+K）+ 快捷键浮层（Ctrl+/）+ 首启向导 */
export default function MainLayout({ children }: { children: React.ReactNode }) {
  const role = useAppWindowRole();
  React.useEffect(() => {
    if (!role) return;
    document.documentElement.dataset.windowRole = role;
    return () => { delete document.documentElement.dataset.windowRole; };
  }, [role]);
  if (role === 'pet') {
    return (
      <>
        <div data-testid="compact-window-boot" className="h-screen w-screen bg-transparent" />
        <PetChatWindowGuard />
      </>
    );
  }
  if (role === 'pet-chat') {
    return (
      <MusicProvider>
        <main id="main-content" tabIndex={-1} className="h-screen overflow-hidden outline-none">{children}</main>
        <PetChatWindowGuard />
      </MusicProvider>
    );
  }
  return (
    <MainBackgroundModeProvider>
      <MusicProvider>
        <div className="relative isolate flex h-screen flex-col overflow-hidden">
          <MainBackground />
          <MainWorkspaceGlass />
          {/* 真机修复：桌面主窗自绘标题条（拖动+窗口按钮 overlay 融入主题）；Web 不渲染 */}
          <AppTitleBar />
          {/* 键盘用户首站：视觉隐藏，聚焦时显现 */}
          <SkipLink />
          <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
            <AppSidebar />
            <main id="main-content" tabIndex={-1} className="flex-1 overflow-auto outline-none">
              {children}
            </main>
          </div>
          <CommandPaletteHost />
          <GlobalSearchHost />
          <ShortcutsHost />
          <SidebarShortcutsHost />
          <GlobalActionsHost />
          <OnboardingHost />
          <ReadinessPill />
          <ReunionSignalHost />
          <DeepLinkHost />
          <PetChatWindowGuard />
        </div>
        <MusicMiniPlayer />
      </MusicProvider>
    </MainBackgroundModeProvider>
  );
}
