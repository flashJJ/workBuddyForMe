/**
 * 控制通道路由表（v5.7 从 control-channel.ts 抽出，避免单文件超行数门禁）。
 * 仅声明路径、请求 schema 与 handler 调用；鉴权/分发仍在 control-channel。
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
  /** 请求体 schema；无体路由（如 mousePosition）传 null */
  schema: z.ZodTypeAny | null;
  invoke(handlers: ComputerChannelHandlers, args: unknown): Promise<unknown> | undefined;
}

export const ROUTES: Route[] = [
  {
    path: '/screen/snapshot',
    schema: screenSnapshotArgsSchema,
    invoke: (h, a) => h.snapshot(a as ScreenSnapshotArgs),
  },
  {
    path: '/displays/list',
    schema: null,
    invoke: (h) => h.displaysList?.(),
  },
  {
    path: '/input/mouse-move',
    schema: mouseMoveArgsSchema,
    invoke: (h, a) => h.mouseMove?.(a as MouseMoveArgs),
  },
  {
    path: '/input/mouse-click',
    schema: mouseClickArgsSchema,
    invoke: (h, a) => h.mouseClick?.(a as MouseClickArgs),
  },
  {
    path: '/input/mouse-scroll',
    schema: mouseScrollArgsSchema,
    invoke: (h, a) => h.mouseScroll?.(a as MouseScrollArgs),
  },
  {
    path: '/input/mouse-position',
    schema: null,
    invoke: (h) => h.mousePosition?.(),
  },
  {
    path: '/input/keyboard-type',
    schema: keyboardTypeArgsSchema,
    invoke: (h, a) => h.keyboardType?.(a as KeyboardTypeArgs),
  },
  {
    path: '/input/keyboard-press',
    schema: keyboardPressArgsSchema,
    invoke: (h, a) => h.keyboardPress?.(a as KeyboardPressArgs),
  },
  {
    path: '/windows/list',
    schema: null,
    invoke: (h) => h.windowList?.(),
  },
  {
    path: '/windows/focus',
    schema: windowFocusArgsSchema,
    invoke: (h, a) => h.windowFocus?.(a as WindowFocusArgs),
  },
  {
    path: '/app/launch',
    schema: appLaunchArgsSchema,
    invoke: (h, a) => h.appLaunch?.(a as AppLaunchArgs),
  },
  {
    path: '/uia/list',
    schema: uiaListArgsSchema,
    invoke: (h, a) => h.uiaList?.(a as UiaListArgs),
  },
  {
    path: '/browser/open',
    schema: browserOpenRequestSchema,
    invoke: (h, a) => h.browserOpen?.(a as BrowserOpenRequest),
  },
  {
    path: '/browser/read',
    schema: browserReadRequestSchema,
    invoke: (h, a) => h.browserRead?.(a as BrowserReadRequest),
  },
  {
    path: '/browser/snapshot',
    schema: browserSnapshotRequestSchema,
    invoke: (h, a) => h.browserSnapshot?.(a as BrowserSnapshotRequest),
  },
  {
    path: '/browser/observe',
    schema: browserObserveRequestSchema,
    invoke: (h, a) => h.browserObserve?.(a as BrowserObserveRequest),
  },
  {
    path: '/browser/click',
    schema: browserClickRequestSchema,
    invoke: (h, a) => h.browserClick?.(a as BrowserClickRequest),
  },
  {
    path: '/browser/type',
    schema: browserTypeRequestSchema,
    invoke: (h, a) => h.browserType?.(a as BrowserTypeRequest),
  },
  {
    path: '/browser/close',
    schema: browserCloseRequestSchema,
    invoke: (h, a) => h.browserClose?.(a as BrowserCloseRequest),
  },
  // v5.7 Pet MCP：独立 Bearer（pet-endpoints.json），默认关闭
  {
    path: '/pet/status',
    schema: null,
    invoke: (h) => h.petStatus?.(),
  },
  {
    path: '/pet/command',
    schema: petCommandRequestSchema,
    invoke: (h, a) => h.petCommand?.(a as PetCommandRequest),
  },
];
