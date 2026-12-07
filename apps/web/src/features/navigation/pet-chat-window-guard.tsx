'use client';

import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';

const CHAT_PATH = '/chat?pet=1&host=pet-window';

/**
 * 私聊独立窗只承载 /chat。侧栏 Link 的客户端导航不会触发主进程 will-navigate，
 * 因此在全局布局中按 IPC 窗口身份守卫：其他工作台路由转交主窗，小窗回到聊天。
 */
export function PetChatWindowGuard() {
  const pathname = usePathname();
  const router = useRouter();
  const [isChatWindow, setIsChatWindow] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    const bridge = window.wbfm?.petChatWindow;
    if (!bridge?.getState) return;
    void bridge.getState().then((state) => {
      if (alive) setIsChatWindow(Boolean(state));
    }, () => {
      // 旧壳/IPC 不可用时不启用守卫，避免误伤主窗。
    });
    return () => { alive = false; };
  }, []);

  React.useEffect(() => {
    if (!isChatWindow || pathname === '/chat') return;
    const current = `${pathname}${window.location.search}${window.location.hash}`;
    window.wbfm?.petChatWindow?.focusMain(current);
    router.replace(CHAT_PATH);
  }, [isChatWindow, pathname, router]);

  return null;
}
