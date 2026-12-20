/**
 * v7.11 Task 2：窗口锚点契约（身份、观测、状态机快照与脱离原因）。
 * 锚点只保存 DIP 相对偏移与不透明身份哈希；不保存标题/正文/URL/截图/绝对路径。
 */
import type {
  AnchorBudgetProposal,
  AnchorEdge,
  DipPoint,
  DipRect,
  MonitorGeometry,
} from '../window-anchor-types';

export interface WindowAnchorProbeIdentity {
  hwnd: number;
  pid: number;
  threadId: number;
  className: string;
  /** GWLP_USERDATA 指纹（Chromium/Electron 等窗口用于区分实例；无值时稳定为 '0'）。 */
  userData: string;
}

export interface WindowAnchorObservation {
  identity: WindowAnchorProbeIdentity;
  rectDip: DipRect;
  visible: boolean;
  minimized: boolean;
  cloaked: boolean;
  toolWindow: boolean;
  noActivate: boolean;
  layered: boolean;
  layeredAlpha?: number;
  processPath?: string;
}

export interface WindowAnchorIdentitySnapshot {
  pid: number;
  threadId: number;
  classHash: string;
  userDataHash: string;
  tokenHash: string;
}

export interface WindowAnchorCoordinateVersion {
  displayId: string;
  scaleFactor: number;
  geometryVersion: number;
}

export interface WindowAnchorRecord {
  anchorGeneration: number;
  petWindowGeneration: number;
  hwnd: number;
  identity: WindowAnchorIdentitySnapshot;
  edge: AnchorEdge;
  offsetDip: DipPoint;
  petSize: { width: number; height: number };
  contactSegment: { start: number; end: number };
  coordinateVersion: WindowAnchorCoordinateVersion;
  attachedAt: number;
}

export type WindowAnchorStatus = 'idle' | 'attached' | 'paused' | 'detached';

export type WindowAnchorDetachReason =
  | 'stopped'
  | 'paused'
  | 'replaced'
  | 'window-closed'
  | 'window-generation-change'
  | 'identity-unverified'
  | 'window-hidden'
  | 'window-minimized'
  | 'window-cloaked'
  | 'window-invalid'
  | 'rect-invalid'
  | 'read-failed'
  | 'monitor-changed'
  | 'no-legal-bounds'
  | 'lag-exceeded'
  | 'catch-up-timeout'
  | 'write-failed'
  | 'motion-denied';

export interface WindowAnchorSnapshot {
  status: WindowAnchorStatus;
  reason: WindowAnchorDetachReason | null;
  anchorGeneration: number;
  petWindowGeneration: number | null;
  hwnd: number | null;
  edge: AnchorEdge | null;
  offsetDip: DipPoint | null;
  movementId: string | null;
  coordinateVersion: WindowAnchorCoordinateVersion | null;
  retries: number;
  identityVerified: boolean;
  lastBounds: DipRect | null;
  targetBounds: DipRect | null;
}

export interface WindowAnchorTrackWindow {
  isDestroyed(): boolean;
  getBounds(): DipRect;
  setBounds?(bounds: DipRect): void;
  setPosition?(x: number, y: number): void;
}

export interface WindowAnchorAttachInput {
  win: WindowAnchorTrackWindow;
  hwnd: number;
  /** 指定附着边缘（拖拽落点）；未指定时按 top → left → right 选择首个合法候选。 */
  edge?: AnchorEdge;
  /** 沿边轴的首选偏移（DIP 相对目标左上角）。 */
  preferredOffsetDip?: DipPoint;
  petWindowGeneration?: number;
}

export interface WindowAnchorTrackerDeps {
  probeWindow: (hwnd: number) => WindowAnchorObservation | null;
  /** 高频按需矩形读取（仅 DWM/GetWindowRect + DIP 转换，不做身份/枚举）。 */
  readRect?: (hwnd: number) => DipRect | null;
  resolveMonitor: (rectDip: DipRect) => MonitorGeometry | null;
  getFixedSize: () => { width: number; height: number };
  getOwnPid?: () => number;
  getPetWindowGeneration?: () => number;
  budget?: AnchorBudgetProposal;
  followIntervalMs?: number;
  identityRecheckMs?: number;
  exclusionZonesDip?: readonly DipRect[];
  now?: () => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  beginMotion?: (win: WindowAnchorTrackWindow) => string | null;
  endMotion?: (movementId: string) => void;
  applyBounds?: (win: WindowAnchorTrackWindow, movementId: string, bounds: DipRect) => boolean;
  onStateChange?: (snapshot: WindowAnchorSnapshot) => void;
  onSettle?: (win: WindowAnchorTrackWindow) => void;
  /**
   * v7.11 Task 5：暂停矩阵判定（锁屏/睡眠/全屏/会议/演示/电池/远程会话）。
   * 只在低频身份复核 tick 与恢复前调用，不新增独立定时器。
   */
  shouldPause?: () => boolean;
  log?: (message: string) => void;
}
