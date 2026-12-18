/**
 * v7.9 Task 6：desktop 外部只读信号模块公开入口（供 pet-manager 接入与单测）。
 */
export {
  ApproachExternalSignalsController,
  createApproachExternalSignalSender,
} from './external-signals';
export type {
  ApproachExternalSignalSink,
  ApproachExternalSignalsDeps,
} from './external-signals';
export {
  buildApproachExternalReobserveRequest,
  readActiveApproachExternalSession,
} from './external-signals-session';
export {
  createApproachExternalSignalMonitor,
  ApproachExternalSignalMonitor,
} from './external-signals-monitor';
export type { ApproachExternalMonitorDeps } from './external-signals-monitor';
export {
  classifyPollObservation,
  classifyWheelObservation,
} from './external-signals-classify';
export type { ApproachExternalObservationOutcome } from './external-signals-classify';
export { createWin32LowLevelMouseHook } from './external-signals-hook';
export type { Win32MouseHookOptions } from './external-signals-hook';
export { createRectPointHitTest, isApproachExternalReason } from './types';
export type {
  ApproachExternalHitTest,
  ApproachExternalMonitorHandle,
  ApproachExternalProbe,
  ApproachExternalProbeContext,
  ApproachExternalRect,
  ApproachExternalSession,
  ApproachMouseHookEvent,
  ApproachMouseHookFactory,
  ApproachMouseHookHandlers,
} from './types';
