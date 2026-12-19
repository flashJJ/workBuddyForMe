/**
 * v7.10 Task 1（R1-4）：路由/动作分类 → 工具 permission/风险级别单一来源。
 * - 6 个只读工具保持 permission='read'、risk='low'；
 * - 11 个写工具（含 window_focus/browser_close）冻结 permission='danger'、risk='high'；
 * - flowBanned 供 FLOW_DESKTOP_CONTROL_TOOLS 派生（只读三件套 + 全部写工具）。
 */
import type { ActionRisk } from './action-contract';

export const READ_TOOL_ROUTES = {
  screen_snapshot: '/screen/snapshot',
  window_list: '/windows/list',
  uia_list: '/uia/list',
  browser_read: '/browser/read',
  browser_snapshot: '/browser/snapshot',
  browser_observe: '/browser/observe',
} as const;
export const WRITE_TOOL_ROUTES = {
  mouse_move: '/input/mouse-move',
  mouse_click: '/input/mouse-click',
  mouse_scroll: '/input/mouse-scroll',
  keyboard_type: '/input/keyboard-type',
  keyboard_press: '/input/keyboard-press',
  window_focus: '/windows/focus',
  app_launch: '/app/launch',
  browser_open: '/browser/open',
  browser_click: '/browser/click',
  browser_type: '/browser/type',
  browser_close: '/browser/close',
} as const;
export type DesktopActionReadToolName = keyof typeof READ_TOOL_ROUTES;
export type DesktopActionWriteToolName = keyof typeof WRITE_TOOL_ROUTES;
export type DesktopActionToolName = DesktopActionReadToolName | DesktopActionWriteToolName;
export type DesktopActionAccess = 'read' | 'write';

export interface DesktopActionMeta {
  readonly toolName: DesktopActionToolName;
  readonly route: string;
  readonly access: DesktopActionAccess;
  readonly permission: 'read' | 'danger';
  readonly risk: ActionRisk;
  /** 是否禁止在 flow 无人值守白名单中出现（仅读三件套与 11 个写工具） */
  readonly flowBanned: boolean;
}

const FLOW_BANNED_READ_TOOLS: ReadonlySet<string> = new Set([
  'screen_snapshot',
  'window_list',
  'uia_list',
]);

function metaFor(
  toolName: DesktopActionToolName,
  route: string,
  access: DesktopActionAccess,
): DesktopActionMeta {
  const permission = access === 'read' ? ('read' as const) : ('danger' as const);
  const risk: ActionRisk = access === 'read' ? 'low' : 'high';
  const flowBanned = access === 'write' || FLOW_BANNED_READ_TOOLS.has(toolName);
  return Object.freeze({ toolName, route, access, permission, risk, flowBanned });
}

function buildMeta(
  routes: Record<string, string>,
  access: DesktopActionAccess,
): Record<string, DesktopActionMeta> {
  const entries = Object.entries(routes).map(([toolName, route]) => [
    toolName,
    metaFor(toolName as DesktopActionToolName, route, access),
  ]);
  return Object.fromEntries(entries) as Record<string, DesktopActionMeta>;
}

/** 17 个桌面工具的元数据（6 只读 + 11 写；写工具一律 danger/high，含 window_focus/browser_close）。 */
export const DESKTOP_ACTION_META: Readonly<Record<DesktopActionToolName, DesktopActionMeta>> =
  Object.freeze({
    ...buildMeta(READ_TOOL_ROUTES, 'read'),
    ...buildMeta(WRITE_TOOL_ROUTES, 'write'),
  }) as Record<DesktopActionToolName, DesktopActionMeta>;

export const DESKTOP_READ_TOOL_NAMES: readonly DesktopActionReadToolName[] = Object.freeze(
  Object.keys(READ_TOOL_ROUTES) as DesktopActionReadToolName[],
);
export const DESKTOP_WRITE_TOOL_NAMES: readonly DesktopActionWriteToolName[] = Object.freeze(
  Object.keys(WRITE_TOOL_ROUTES) as DesktopActionWriteToolName[],
);

/** flow 无人值守禁用清单（由元数据 flowBanned 派生，不再独立维护第二份名单）。 */
export const DESKTOP_FLOW_BANNED_TOOLS: readonly DesktopActionToolName[] = Object.freeze(
  (Object.keys(DESKTOP_ACTION_META) as DesktopActionToolName[]).filter(
    (name) => DESKTOP_ACTION_META[name].flowBanned,
  ),
);
