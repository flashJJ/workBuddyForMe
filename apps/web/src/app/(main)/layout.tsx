'use client';

import * as React from 'react';
import { AppSidebar } from '@/components/layout/app-sidebar';
import { SkipLink } from '@/components/layout/skip-link';
import { CommandPaletteHost } from '@/features/command-palette';
import { GlobalSearchHost } from '@/features/global-search';
import { ShortcutsHost } from '@/features/shortcuts';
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
        <div className="relative isolate flex h-screen overflow-hidden">
          <MainBackground />
          <MainWorkspaceGlass />
          {/* 键盘用户首站：视觉隐藏，聚焦时显现 */}
          <SkipLink />
          <AppSidebar />
          <main id="main-content" tabIndex={-1} className="flex-1 overflow-auto outline-none">
            {children}
          </main>
          <CommandPaletteHost />
          <GlobalSearchHost />
          <ShortcutsHost />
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
