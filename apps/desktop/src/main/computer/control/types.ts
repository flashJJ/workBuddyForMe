/**
 * 控制通道处理器与授权契约（v5.7 从 control-channel.ts 抽出）。
 *
 * 路由表与通道服务都只依赖本文件，避免 control-channel ↔ routes 类型环。
 */
import type {
  AppLaunchArgs,
  BrowserActionResponse,
  BrowserClickRequest,
  BrowserCloseRequest,
  BrowserCloseResponse,
  BrowserObserveRequest,
  BrowserObserveResponse,
  BrowserOpenRequest,
  BrowserOpenResponse,
  BrowserReadRequest,
  BrowserReadResponse,
  BrowserSnapshotRequest,
  BrowserSnapshotResponse,
  BrowserTypeRequest,
  InputActionResponse,
  KeyboardPressArgs,
  KeyboardTypeArgs,
  MouseClickArgs,
  MouseMoveArgs,
  MousePositionResponse,
  MouseScrollArgs,
  PetCommandRequest,
  PetCommandResponse,
  PetStatusResponse,
  ScreenSnapshotArgs,
  ScreenSnapshotResponse,
  UiaListArgs,
  UiaListResponse,
  WindowFocusArgs,
  WindowListResponse,
  DisplayGeometrySnapshot,
} from '@wbfm/shared/schemas';
import type http from 'node:http';

/**
 * 每个路由一个 handler，缺省（undefined）表示该能力不可用 → 404。
 * 桌面端主进程实现全部；测试可只注入需要的子集。
 */
export interface ComputerChannelHandlers {
  snapshot(args: ScreenSnapshotArgs): Promise<ScreenSnapshotResponse>;
  displaysList?(): Promise<DisplayGeometrySnapshot>;
  mouseMove?(args: MouseMoveArgs): Promise<InputActionResponse>;
  mouseClick?(args: MouseClickArgs): Promise<InputActionResponse>;
  mouseScroll?(args: MouseScrollArgs): Promise<InputActionResponse>;
  mousePosition?(): Promise<MousePositionResponse>;
  keyboardType?(args: KeyboardTypeArgs): Promise<InputActionResponse>;
  keyboardPress?(args: KeyboardPressArgs): Promise<InputActionResponse>;
  windowList?(): Promise<WindowListResponse>;
  windowFocus?(args: WindowFocusArgs): Promise<InputActionResponse>;
  appLaunch?(args: AppLaunchArgs): Promise<InputActionResponse>;
  uiaList?(args: UiaListArgs): Promise<UiaListResponse>;
  /** v2.13 M5：隔离网页会话 */
  browserOpen?(args: BrowserOpenRequest): Promise<BrowserOpenResponse>;
  browserRead?(args: BrowserReadRequest): Promise<BrowserReadResponse>;
  browserSnapshot?(args: BrowserSnapshotRequest): Promise<BrowserSnapshotResponse>;
  browserObserve?(args: BrowserObserveRequest): Promise<BrowserObserveResponse>;
  browserClick?(args: BrowserClickRequest): Promise<BrowserActionResponse>;
  browserType?(args: BrowserTypeRequest): Promise<BrowserActionResponse>;
  browserClose?(args: BrowserCloseRequest): Promise<BrowserCloseResponse>;
  /** v5.7 Pet MCP：状态读取与白名单命令 */
  petStatus?(): Promise<PetStatusResponse>;
  petCommand?(args: PetCommandRequest): Promise<PetCommandResponse>;
}

export interface PetChannelAuth {
  /** 读取 pet-endpoints.json：mcp.enabled */
  enabled(): boolean;
  /** Bearer 必须与 mcp.token 精确匹配 */
  authenticate(req: http.IncomingMessage): boolean;
}
