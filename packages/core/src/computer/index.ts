/** @域 barrel 桌面控制通道客户端（v1.1 M2 域子路径化；工具本身归 tools 域） */
export {
  createComputerChannelClient,
  ChannelUnavailableError,
  type ComputerChannelClient,
} from './channel-client';
export {
  captureInternalControlTokenFromEnv,
  getInternalControlToken,
  closeRunBrowserSession,
  type CloseRunBrowserSessionOptions,
} from './internal';
export {
  selectObservationWindow, selectUiaObservationElement, uiaElementObservationTarget,
  windowObservationTarget, uiaTargetKind, type WindowObservationPlan, type UiaObservationPlan,
} from './observation';
export {
  WindowUiaObservationProvider, type ObservationChannel, type DesktopObservationQuery,
  type DesktopObservationOptions, type DesktopObservationResult, type ObservationAudit,
  type ObservationCandidate, type DesktopObservationProviderOptions,
  type ObservationTargetMeta,
} from './observation-provider';
export {
  BrowserDomObservationProvider, browserElementKind,
  type BrowserDomObservationProviderOptions,
  type DesktopObservedTargetBinding,
  type DesktopObservationPayload,
} from './browser-observation';
export * from './external';
