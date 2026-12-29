/** v7.67 M2：观察运行时对外接口契约（v7.70 后续维护从 runtime.ts 外迁，守行数门禁）。 */
import type {
  ObservationAnalyzeRequest,
  ObservationSceneSummary,
} from '@wbfm/shared/schemas';
import type { ObservationDesktopStatus, ObservationSceneEvent } from '@wbfm/shared/observation';
import type { ObservationPowerMonitorLike } from '../context';
import type {
  ObservationForegroundProbe,
  ObservationFramePayload,
  ObservationRuntimeSettings,
} from '../contracts';
import type { ObservationSchedulerTimers } from '../scheduler';
import type { ObservationAnalyzeTransportResult } from '../transport';

export interface ObservationRuntimeDeps {
  monitor: ObservationPowerMonitorLike;
  probeForeground: () => Promise<ObservationForegroundProbe | null>;
  capture: () => Promise<ObservationFramePayload>;
  analyze: (payload: ObservationAnalyzeRequest) => Promise<ObservationAnalyzeTransportResult>;
  timers?: ObservationSchedulerTimers;
  now?: () => number;
  idleSkipSec?: number;
  sensitiveProcessNames?: readonly string[];
  auditLimit?: number;
  onStatus?: (status: ObservationDesktopStatus) => void;
  /** v7.67 M3：场景摘要事件（非敏感；用于短气泡/场景 store） */
  onScene?: (event: ObservationSceneEvent) => void;
  /** v7.67 M3：暂停/清除/关闭/停止时通知清理服务端短 TTL store */
  onInvalidate?: () => void;
}

export interface ObservationRuntime {
  configure(settings: ObservationRuntimeSettings): ObservationDesktopStatus;
  pause(): ObservationDesktopStatus;
  resume(): ObservationDesktopStatus;
  clear(): ObservationDesktopStatus;
  /** v7.67 M3：停止在途观察并丢弃结果（不清定时设置） */
  stopObserving(): ObservationDesktopStatus;
  /** v7.67 M3：手动单次入口（可携带设置快照，不受定时开关与退避影响；单飞互斥） */
  runOnce(settings?: ObservationRuntimeSettings): Promise<ObservationSceneSummary | null>;
  /** v7.67 M5：桌宠关闭即拆除（停定时器/丢在途/清场景/审计/服务端 store） */
  onPetClosed(): ObservationDesktopStatus;
  getScene(): ObservationSceneSummary | null;
  getStatus(): ObservationDesktopStatus;
  dispose(): void;
}
