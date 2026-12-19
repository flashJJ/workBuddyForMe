import fs from 'node:fs';
import { resolveDataPath } from '@wbfm/config';
import {
  COMPUTER_CHANNEL_FILE,
  computerChannelInfoSchema,
  displayGeometrySnapshotSchema,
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

/** v7.10 Task 4：真实写 dispatch 传输结果（由 classifyWriteResponse 归类，不在传输层判定成功） */
export interface WriteDispatchTransportResult {
  status?: number;
  bodyText?: string;
  /** 仅当可证明请求未建立（ECONNREFUSED）时为 true */
  connectionRefused?: boolean;
  preDispatchError?: 'channel_info_unavailable' | 'invalid_request';
}

export interface ComputerChannelClient {
  /** 读发现文件；文件缺失/损坏/契约不符一律返回 null（视为纯 Web 模式） */
  getInfo(): ComputerChannelInfo | null;
  /**
   * v7.10 Task 4：唯一写路由传输（带一次性票头与已规范化 canonical body）。
   * 不重试、不补默认、不记录 ticket/token 日志；结果交给 classifyWriteResponse 归类。
   */
  dispatchWrite(
    args: { route: string; canonicalBody: string; ticketId: string },
    signal?: AbortSignal,
  ): Promise<WriteDispatchTransportResult>;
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
const MAX_WRITE_RESPONSE_BYTES = 64 * 1024;
const WRITE_ROUTE_RE = /^\/[A-Za-z0-9/_-]{1,120}$/;
const ACTION_TICKET_RE = /^[A-Za-z0-9_-]{16,128}$/;

function isConnectionRefusedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const direct = (error as { code?: unknown }).code;
  const cause = (error as { cause?: { code?: unknown } }).cause;
  return direct === 'ECONNREFUSED' || cause?.code === 'ECONNREFUSED';
}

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

  /**
   * v7.10 R1-5：协议层不再二次 parse/补默认/改写参数；参数已由 core 侧 normalizeDesktopAction 规范化，
   * 直接发送给定对象，由 desktop 严格 schema 校验（不产生第二默认值来源）。
   */
  async function post<T>(route: string, body: unknown, signal: AbortSignal | undefined): Promise<T> {
    const info = getInfo();
    if (!info) {
      throw new ChannelUnavailableError('未检测到桌面端控制通道（发现文件缺失或无效）');
    }
    const payload = body ?? {};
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

  async function dispatchWrite(
    args: { route: string; canonicalBody: string; ticketId: string },
    signal?: AbortSignal,
  ): Promise<WriteDispatchTransportResult> {
    const info = getInfo();
    if (!info) return { preDispatchError: 'channel_info_unavailable' };
    if (!WRITE_ROUTE_RE.test(args.route) || !ACTION_TICKET_RE.test(args.ticketId)) {
      return { preDispatchError: 'invalid_request' };
    }
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await doFetch(`${info.url}${args.route}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${info.token}`,
          'x-wbfm-action-ticket': args.ticketId,
        },
        body: args.canonicalBody,
        signal: combined,
      });
    } catch (error) {
      if (isConnectionRefusedError(error)) return { connectionRefused: true };
      return {};
    }
    let bodyText: string;
    try {
      bodyText = await res.text();
    } catch {
      return { status: res.status };
    }
    if (Buffer.byteLength(bodyText, 'utf8') > MAX_WRITE_RESPONSE_BYTES) {
      return { status: res.status };
    }
    return { status: res.status, bodyText };
  }

  return {
    getInfo,
    dispatchWrite,
    snapshot: (args, signal) => post('/screen/snapshot', args, signal),
    displaysList: async (signal) => displayGeometrySnapshotSchema.parse(
      await post('/displays/list', {}, signal)),
    mouseMove: (args, signal) => post('/input/mouse-move', args, signal),
    mouseClick: (args, signal) => post('/input/mouse-click', args, signal),
    mouseScroll: (args, signal) => post('/input/mouse-scroll', args, signal),
    keyboardType: (args, signal) => post('/input/keyboard-type', args, signal),
    keyboardPress: (args, signal) => post('/input/keyboard-press', args, signal),
    windowList: (signal) => post('/windows/list', {}, signal),
    windowFocus: (args, signal) => post('/windows/focus', args, signal),
    appLaunch: (args, signal) => post('/app/launch', args, signal),
    uiaList: (args, signal) => post('/uia/list', args, signal),
    browserOpen: (args, signal) => post('/browser/open', args, signal),
    browserRead: (args, signal) => post('/browser/read', args, signal),
    browserSnapshot: (args, signal) => post('/browser/snapshot', args, signal),
    browserObserve: (args, signal) => post('/browser/observe', args, signal),
    browserClick: (args, signal) => post('/browser/click', args, signal),
    browserType: (args, signal) => post('/browser/type', args, signal),
    browserClose: (args, signal) => post('/browser/close', args, signal),
  };
}
