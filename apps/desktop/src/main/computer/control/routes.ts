/**
 * 控制通道路由表（v5.7 从 control-channel.ts 抽出，避免单文件超行数门禁）。
 * 仅声明路径、读写分类、请求 schema 与 handler 调用；鉴权/分发仍在 control-channel。
 * v7.10 Task 0：Route 增加 access 分类，写路由必须经写守卫（当前默认 403 拒绝）。
 */
import {
  appLaunchArgsSchema,
  browserClickRequestSchema,
  browserCloseRequestSchema,
  browserObserveRequestSchema,
  browserOpenRequestSchema,
  browserReadRequestSchema,
  browserSnapshotRequestSchema,
  browserTypeRequestSchema,
  keyboardPressArgsSchema,
  keyboardTypeArgsSchema,
  mouseClickArgsSchema,
  mouseMoveArgsSchema,
  mouseScrollArgsSchema,
  petCommandRequestSchema,
  screenSnapshotArgsSchema,
  uiaListArgsSchema,
  windowFocusArgsSchema,
  type AppLaunchArgs,
  type BrowserClickRequest,
  type BrowserCloseRequest,
  type BrowserObserveRequest,
  type BrowserOpenRequest,
  type BrowserReadRequest,
  type BrowserSnapshotRequest,
  type BrowserTypeRequest,
  type KeyboardPressArgs,
  type KeyboardTypeArgs,
  type MouseClickArgs,
  type MouseMoveArgs,
  type MouseScrollArgs,
  type PetCommandRequest,
  type ScreenSnapshotArgs,
  type UiaListArgs,
  type WindowFocusArgs,
} from '@wbfm/shared/schemas';
import type { z } from 'zod';
import type { ComputerChannelHandlers } from './types';

export interface Route {
  path: string;
  /** v7.10 Task 0：读写路由分类；写路由必须经写守卫，当前默认拒绝 */
  access: 'read' | 'write';
  /** 请求体 schema；无体路由（如 mousePosition）传 null */
  schema: z.ZodTypeAny | null;
  invoke(handlers: ComputerChannelHandlers, args: unknown): Promise<unknown> | undefined;
}

export const ROUTES: Route[] = [
  {
    path: '/screen/snapshot',
    access: 'read',
    schema: screenSnapshotArgsSchema,
    invoke: (h, a) => h.snapshot(a as ScreenSnapshotArgs),
  },
  {
    path: '/displays/list',
    access: 'read',
    schema: null,
    invoke: (h) => h.displaysList?.(),
  },
  {
    path: '/input/mouse-move',
    access: 'write',
    schema: mouseMoveArgsSchema,
    invoke: (h, a) => h.mouseMove?.(a as MouseMoveArgs),
  },
  {
    path: '/input/mouse-click',
    access: 'write',
    schema: mouseClickArgsSchema,
    invoke: (h, a) => h.mouseClick?.(a as MouseClickArgs),
  },
  {
    path: '/input/mouse-scroll',
    access: 'write',
    schema: mouseScrollArgsSchema,
    invoke: (h, a) => h.mouseScroll?.(a as MouseScrollArgs),
  },
  {
    path: '/input/mouse-position',
    access: 'read',
    schema: null,
    invoke: (h) => h.mousePosition?.(),
  },
  {
    path: '/input/keyboard-type',
    access: 'write',
    schema: keyboardTypeArgsSchema,
    invoke: (h, a) => h.keyboardType?.(a as KeyboardTypeArgs),
  },
  {
    path: '/input/keyboard-press',
    access: 'write',
    schema: keyboardPressArgsSchema,
    invoke: (h, a) => h.keyboardPress?.(a as KeyboardPressArgs),
  },
  {
    path: '/windows/list',
    access: 'read',
    schema: null,
    invoke: (h) => h.windowList?.(),
  },
  {
    path: '/windows/focus',
    access: 'write',
    schema: windowFocusArgsSchema,
    invoke: (h, a) => h.windowFocus?.(a as WindowFocusArgs),
  },
  {
    path: '/app/launch',
    access: 'write',
    schema: appLaunchArgsSchema,
    invoke: (h, a) => h.appLaunch?.(a as AppLaunchArgs),
  },
  {
    path: '/uia/list',
    access: 'read',
    schema: uiaListArgsSchema,
    invoke: (h, a) => h.uiaList?.(a as UiaListArgs),
  },
  {
    path: '/browser/open',
    access: 'write',
    schema: browserOpenRequestSchema,
    invoke: (h, a) => h.browserOpen?.(a as BrowserOpenRequest),
  },
  {
    path: '/browser/read',
    access: 'read',
    schema: browserReadRequestSchema,
    invoke: (h, a) => h.browserRead?.(a as BrowserReadRequest),
  },
  {
    path: '/browser/snapshot',
    access: 'read',
    schema: browserSnapshotRequestSchema,
    invoke: (h, a) => h.browserSnapshot?.(a as BrowserSnapshotRequest),
  },
  {
    path: '/browser/observe',
    access: 'read',
    schema: browserObserveRequestSchema,
    invoke: (h, a) => h.browserObserve?.(a as BrowserObserveRequest),
  },
  {
    path: '/browser/click',
    access: 'write',
    schema: browserClickRequestSchema,
    invoke: (h, a) => h.browserClick?.(a as BrowserClickRequest),
  },
  {
    path: '/browser/type',
    access: 'write',
    schema: browserTypeRequestSchema,
    invoke: (h, a) => h.browserType?.(a as BrowserTypeRequest),
  },
  {
    path: '/browser/close',
    access: 'write',
    schema: browserCloseRequestSchema,
    invoke: (h, a) => h.browserClose?.(a as BrowserCloseRequest),
  },
  // v5.7 Pet MCP：独立 Bearer（pet-endpoints.json），默认关闭
  {
    path: '/pet/status',
    access: 'read',
    schema: null,
    invoke: (h) => h.petStatus?.(),
  },
  {
    path: '/pet/command',
    access: 'read',
    schema: petCommandRequestSchema,
    invoke: (h, a) => h.petCommand?.(a as PetCommandRequest),
  },
];

/** v7.10 Task 0：写路由集合（11 条，必须经写守卫，当前默认 403 拒绝） */
export const WRITE_ROUTES: readonly Route[] = ROUTES.filter((r) => r.access === 'write');

/** v7.10 Task 0：只读路由集合（含 /pet/* 独立鉴权路由） */
export const READ_ROUTES: readonly Route[] = ROUTES.filter((r) => r.access === 'read');

/** 按路径判断是否写路由（含 method 非 POST 时按写协议错误返回的判定） */
export function isWriteRoutePath(path: string): boolean {
  return WRITE_ROUTES.some((r) => r.path === path);
}
