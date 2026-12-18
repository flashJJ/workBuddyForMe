import fs from 'node:fs';
import { resolveDataPath } from '@wbfm/config';
import {
  browserClickRequestSchema,
  browserCloseRequestSchema,
  browserObserveRequestSchema,
  browserOpenRequestSchema,
  browserReadRequestSchema,
  browserSnapshotRequestSchema,
  browserTypeRequestSchema,
  COMPUTER_CHANNEL_FILE,
  appLaunchArgsSchema,
  computerChannelInfoSchema,
  keyboardPressArgsSchema,
  keyboardTypeArgsSchema,
  mouseClickArgsSchema,
  mouseMoveArgsSchema,
  mouseScrollArgsSchema,
  screenSnapshotArgsSchema,
  displayGeometrySnapshotSchema,
  uiaListArgsSchema,
  windowFocusArgsSchema,
  type AppLaunchArgs,
  type BrowserActionResponse,
  type BrowserClickRequest,
  type BrowserCloseRequest,
  type BrowserCloseResponse,
  type BrowserObserveRequest,
  type BrowserObserveResponse,
  type BrowserOpenRequest,
  type BrowserOpenResponse,
  type BrowserReadRequest,
  type BrowserReadResponse,
  type BrowserSnapshotRequest,
  type BrowserSnapshotResponse,
  type BrowserTypeRequest,
  type ComputerChannelInfo,
  type InputActionResponse,
  type KeyboardPressArgs,
  type KeyboardTypeArgs,
  type MouseClickArgs,
  type MouseMoveArgs,
  type MouseScrollArgs,
  type ScreenSnapshotArgs,
  type ScreenSnapshotResponse,
  type DisplayGeometrySnapshot,
  type UiaListArgs,
  type UiaListResponse,
  type WindowFocusArgs,
  type WindowListResponse,
} from '@wbfm/shared/schemas';
import type { ZodType } from 'zod';

/** 桌面端控制通道不可用（纯 Web 模式 / 通道未就绪 / 请求失败） */
export class ChannelUnavailableError extends Error {
  /** HTTP 状态与脱敏错误码（如 uia_permission_denied）；网络错误缺省。 */
  status?: number;
  code?: string;
  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = 'ChannelUnavailableError';
    if (status !== undefined) this.status = status;
    if (code !== undefined) this.code = code;
  }
}

export interface ComputerChannelClient {
  /** 读发现文件；文件缺失/损坏/契约不符一律返回 null（视为纯 Web 模式） */
  getInfo(): ComputerChannelInfo | null;
  /** 调用屏幕截图；通道缺失或请求失败抛 ChannelUnavailableError */
  snapshot(args: ScreenSnapshotArgs, signal?: AbortSignal): Promise<ScreenSnapshotResponse>;
  displaysList(signal?: AbortSignal): Promise<DisplayGeometrySnapshot>;
  mouseMove(args: MouseMoveArgs, signal?: AbortSignal): Promise<InputActionResponse>;
  mouseClick(args: MouseClickArgs, signal?: AbortSignal): Promise<InputActionResponse>;
  mouseScroll(args: MouseScrollArgs, signal?: AbortSignal): Promise<InputActionResponse>;
  keyboardType(args: KeyboardTypeArgs, signal?: AbortSignal): Promise<InputActionResponse>;
  keyboardPress(args: KeyboardPressArgs, signal?: AbortSignal): Promise<InputActionResponse>;
  windowList(signal?: AbortSignal): Promise<WindowListResponse>;
  windowFocus(args: WindowFocusArgs, signal?: AbortSignal): Promise<InputActionResponse>;
  appLaunch(args: AppLaunchArgs, signal?: AbortSignal): Promise<InputActionResponse>;
  uiaList(args: UiaListArgs, signal?: AbortSignal): Promise<UiaListResponse>;
  /** v2.13 M5：隔离网页会话（均绑定 runId） */
  browserOpen(args: BrowserOpenRequest, signal?: AbortSignal): Promise<BrowserOpenResponse>;
  browserRead(args: BrowserReadRequest, signal?: AbortSignal): Promise<BrowserReadResponse>;
  browserSnapshot(
    args: BrowserSnapshotRequest,
    signal?: AbortSignal,
  ): Promise<BrowserSnapshotResponse>;
  /** v7.9 Task 4：只读 DOM/ARIA 观察（不点击、不输入、不导航） */
  browserObserve(
    args: BrowserObserveRequest,
    signal?: AbortSignal,
  ): Promise<BrowserObserveResponse>;
  browserClick(args: BrowserClickRequest, signal?: AbortSignal): Promise<BrowserActionResponse>;
  browserType(args: BrowserTypeRequest, signal?: AbortSignal): Promise<BrowserActionResponse>;
  browserClose(args: BrowserCloseRequest, signal?: AbortSignal): Promise<BrowserCloseResponse>;
}

export interface ComputerChannelClientOptions {
  /** 测试注入：发现文件路径（默认 resolveDataPath(COMPUTER_CHANNEL_FILE)） */
  infoPath?: string;
  /** 测试注入：fetch 实现 */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export function createComputerChannelClient(
  options: ComputerChannelClientOptions = {},
): ComputerChannelClient {
  const infoPath = options.infoPath ?? resolveDataPath(COMPUTER_CHANNEL_FILE);
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  function getInfo(): ComputerChannelInfo | null {
    try {
      const raw = fs.readFileSync(infoPath, 'utf8');
      const parsed = computerChannelInfoSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async function post<T>(route: string, body: unknown, signal: AbortSignal | undefined, schema?: ZodType): Promise<T> {
    const info = getInfo();
    if (!info) {
      throw new ChannelUnavailableError('未检测到桌面端控制通道（发现文件缺失或无效）');
    }
    // fail-fast：发请求前先过参数 schema，非法参数不占用网络往返
    const payload = schema ? schema.parse(body ?? {}) : (body ?? {});
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await doFetch(`${info.url}${route}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${info.token}`,
        },
        body: JSON.stringify(payload),
        signal: combined,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new ChannelUnavailableError(`控制通道请求失败：${detail}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let code: string | undefined;
      try {
        const body = JSON.parse(text) as { error?: unknown };
        if (typeof body?.error === 'string' && body.error.length <= 80) code = body.error;
      } catch {
        code = undefined;
      }
      throw new ChannelUnavailableError(`控制通道返回 HTTP ${res.status}：${text.slice(0, 200)}`, res.status, code);
    }
    return (await res.json()) as T;
  }

  return {
    getInfo,
    snapshot: (args, signal) => post('/screen/snapshot', args, signal, screenSnapshotArgsSchema),
    displaysList: async (signal) => displayGeometrySnapshotSchema.parse(
      await post('/displays/list', {}, signal)),
    mouseMove: (args, signal) => post('/input/mouse-move', args, signal, mouseMoveArgsSchema),
    mouseClick: (args, signal) => post('/input/mouse-click', args, signal, mouseClickArgsSchema),
    mouseScroll: (args, signal) => post('/input/mouse-scroll', args, signal, mouseScrollArgsSchema),
    keyboardType: (args, signal) => post('/input/keyboard-type', args, signal, keyboardTypeArgsSchema),
    keyboardPress: (args, signal) => post('/input/keyboard-press', args, signal, keyboardPressArgsSchema),
    windowList: (signal) => post('/windows/list', {}, signal),
    windowFocus: (args, signal) => post('/windows/focus', args, signal, windowFocusArgsSchema),
    appLaunch: (args, signal) => post('/app/launch', args, signal, appLaunchArgsSchema),
    uiaList: (args, signal) => post('/uia/list', args, signal, uiaListArgsSchema),
    browserOpen: (args, signal) => post('/browser/open', args, signal, browserOpenRequestSchema),
    browserRead: (args, signal) => post('/browser/read', args, signal, browserReadRequestSchema),
    browserSnapshot: (args, signal) =>
      post('/browser/snapshot', args, signal, browserSnapshotRequestSchema),
    browserObserve: (args, signal) =>
      post('/browser/observe', args, signal, browserObserveRequestSchema),
    browserClick: (args, signal) =>
      post('/browser/click', args, signal, browserClickRequestSchema),
    browserType: (args, signal) => post('/browser/type', args, signal, browserTypeRequestSchema),
    browserClose: (args, signal) =>
      post('/browser/close', args, signal, browserCloseRequestSchema),
  };
}
