/**
 * v7.10 Task 4/7：无空间观察目标的服务端派生目标（等价显式服务端 desktopTarget）。
 *
 * - 仅允许 `app_launch` 与 `browser_open`：其目标由服务端规范化参数唯一决定
 *   （可执行文件标识 / 完整 http(s) URL），不存在可过期、被移动或被遮挡的空间矩形；
 * - `browser_close` 以及 mouse/keyboard/window/browser_click/browser_type 不在此列，
 *   仍必须由观察登记的空间目标（registry verified）复核，保持 fail-closed；
 * - 通过本判定只豁免“空间目标登记项存在性”，策略、审批、AttemptGrant、RouteTicket、
 *   在线 redeem、停止代际与 bodyHash 复核全部照常执行。
 */

const DERIVED_TARGET_ROUTES: Readonly<Record<string, string>> = {
  app_launch: '/app/launch',
  browser_open: '/browser/open',
};

/** 与桌面门控 deriveTargetId 对齐：仅从服务端规范化参数派生目标标识 */
export function deriveServerDesktopTargetId(
  toolName: string,
  normalizedArgs: Readonly<Record<string, unknown>>,
): string | null {
  if (toolName === 'app_launch') {
    const target = normalizedArgs.target;
    return typeof target === 'string' && target.length > 0 ? `app:${target}` : null;
  }
  if (toolName === 'browser_open') {
    const url = normalizedArgs.url;
    return typeof url === 'string' && url.length > 0 ? `browser:${url}` : null;
  }
  return null;
}

export interface ServerDerivedDesktopTargetInput {
  toolName: string;
  targetId: string;
  observationGeneration: number;
  normalizedArgs: Readonly<Record<string, unknown>>;
}

/** 执行前复核：确认 ActionContext 的派生目标与当前规范化参数逐字一致（generation 必须为 0） */
export function isServerDerivedDesktopTarget(input: ServerDerivedDesktopTargetInput): boolean {
  if (input.observationGeneration !== 0) return false;
  const expected = deriveServerDesktopTargetId(input.toolName, input.normalizedArgs);
  return expected !== null && input.targetId === expected;
}

export interface ServerDerivedDesktopTicketInput {
  route: string;
  targetId: string;
  observationGeneration: number;
}

/**
 * 在线 redeem 复核：对派生目标（无 registry 登记项）只接受固定路由 + 目标形状 + generation 0；
 * 调用方必须先完成 runControl/stopEpoch/runGeneration 复核，再调用本判定。
 */
export function isServerDerivedDesktopTicket(input: ServerDerivedDesktopTicketInput): boolean {
  if (input.observationGeneration !== 0) return false;
  if (input.targetId.length === 0) return false;
  if (input.route === DERIVED_TARGET_ROUTES.app_launch) {
    return input.targetId.startsWith('app:') && input.targetId.length > 4;
  }
  if (input.route === DERIVED_TARGET_ROUTES.browser_open) {
    return input.targetId.startsWith('browser:') && input.targetId.length > 8;
  }
  return false;
}
