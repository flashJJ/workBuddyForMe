'use client';

import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { AppWindowRole } from '@wbfm/shared/pet';

const CHAT_PATH = '/chat?pet=1&host=pet-window';
const noopSubscribe = () => () => {};

function readRole(): AppWindowRole | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.wbfm?.appWindow?.getRoleSync?.() ?? null;
  } catch {
    return null;
  }
}

/** 同步角色在 hydration 后立即生效；异步 getRole 仅兼容旧 preload。 */
export function useAppWindowRole(): AppWindowRole | null {
  const syncRole = React.useSyncExternalStore(noopSubscribe, readRole, () => null);
  const [fallback, setFallback] = React.useState<AppWindowRole | null>(null);
  React.useEffect(() => {
    if (syncRole) return;
    let alive = true;
    const pending = window.wbfm?.appWindow?.getRole?.();
    if (!pending) return;
    void pending.then((next) => {
      if (alive) setFallback(next);
    }).catch(() => { /* 无 IPC 的纯浏览器保持普通工作台。 */ });
    return () => { alive = false; };
  }, [syncRole]);
  return syncRole ?? fallback;
}

export function PetChatWindowGuard() {
  const pathname = usePathname();
  const router = useRouter();
  const role = useAppWindowRole();

  React.useEffect(() => {
    if (role === 'pet-chat' && pathname !== '/chat') {
      const current = `${pathname}${window.location.search}${window.location.hash}`;
      window.wbfm?.petChatWindow?.focusMain(current);
      router.replace(CHAT_PATH);
    } else if (role === 'pet-chat' && pathname === '/chat') {
      const query = new URLSearchParams(window.location.search);
      if (query.get('pet') !== '1' || query.get('host') !== 'pet-window') router.replace(CHAT_PATH);
    } else if (role === 'pet' && pathname !== '/pet') {
      router.replace('/pet');
    }
  }, [role, pathname, router]);

  return null;
}
