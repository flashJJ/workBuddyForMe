import { DEV_SERVER_URL } from '../../../config';
import type { WindowBootInfo } from '../../../window';

/** 仅同源、非 /chat 的站内整页导航需要转交主窗；外链交给既有窗口策略。 */
export function petChatWorkbenchPath(
  target: string,
  boot: WindowBootInfo | null,
): string | null {
  try {
    const base = (boot?.url ?? DEV_SERVER_URL).replace(/\/+$/, '');
    const url = new URL(target);
    if (url.origin !== new URL(base).origin) return null;
    if (url.pathname === '/chat' || url.pathname === '/pet') return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}
