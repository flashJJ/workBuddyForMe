/** v7.67 M2：桌面主进程观察运行时契约（纯类型，不依赖 Electron）。 */
import type {
  ObservationContext,
  ObservationFallbackInput,
  ObservationFramePayload,
  ObservationSceneSummary,
} from '@wbfm/shared/schemas';

export interface ObservationRuntimeSettings {
  enabled: boolean;
  /** 归一化后的间隔秒数（60–86400 整数，默认 300） */
  petObservationIntervalSec?: number;
  petObservationScreenshot?: boolean;
  petCloudVision?: boolean;
  /** 现有隐私模式：任一非 off 模式视为隐私开启 */
  privacy?: boolean;
}

export interface ObservationRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ObservationDisplayInfo {
  displayId: string;
  geometryVersion: number;
  scaleFactor: number;
  boundsDip: ObservationRect;
  boundsPhysical: ObservationRect;
  workAreaPhysical: ObservationRect;
}

export interface ObservationCaptureDisplay extends ObservationDisplayInfo {
  physicalWidth: number;
  physicalHeight: number;
}

/** 前台窗口只读探针（仅进程名与物理矩形；不携带窗口标题/路径） */
export interface ObservationForegroundProbe {
  processName: string;
  rect: ObservationRect;
  workAreaPhysical: ObservationRect;
  /** v7.67 M5：显示器完整物理边界（区分最大化窗口与真全屏；缺省按覆盖工作区兼容旧桩） */
  boundsPhysical?: ObservationRect;
}

export type ObservationTickOutcome = 'success' | 'skipped' | 'failure';
export type ObservationAuditResult = 'success' | 'empty' | 'unavailable' | 'invalid';
export type ObservationAuditKind = 'foreground_metadata' | 'uia_tree' | 'screenshot' | 'cloud_vision';

export type {
  ObservationContext,
  ObservationFallbackInput,
  ObservationFramePayload,
  ObservationSceneSummary,
};
