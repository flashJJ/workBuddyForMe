/**
 * v7.38 P0-3：桌面窗口同源导航守卫（纯函数 + webContents 接线）。
 * 主窗/桌宠/舞台/私聊窗只能停留在应用自身 origin；站外导航一律阻断，
 * 外链仍由各窗口既有的 setWindowOpenHandler 交给系统浏览器。
 */
export function isAppOriginUrl(target: string, baseUrl: string): boolean {
  try {
    return new URL(target).origin === new URL(baseUrl).origin;
  } catch {
    return false;
  }
}

export interface AppOriginNavigateEvent {
  preventDefault(): void;
  url: string;
}

interface NavigateWebContents {
  on(event: 'will-navigate', cb: (event: AppOriginNavigateEvent) => void): unknown;
}

/** 在 will-navigate 阻断离开应用 origin 的主框架导航；同源放行。 */
export function attachAppOriginGuard(webContents: NavigateWebContents, baseUrl: string): void {
  webContents.on('will-navigate', (event) => {
    if (!isAppOriginUrl(event.url, baseUrl)) event.preventDefault();
  });
}
