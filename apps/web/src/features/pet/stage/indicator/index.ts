/** v7.9 Task 6：非拦截目标指示/歧义确认/生命周期（pet 渲染层安全裁剪，无桌面 overlay 写入） */
export { TargetHighlightLayer } from './target-highlight-layer';
export type { TargetHighlightLayerProps } from './target-highlight-layer';
export { TargetConfirmPrompt } from './target-confirm-prompt';
export type { TargetConfirmPromptProps } from './target-confirm-prompt';
export { useTargetIndicator } from './use-target-indicator';
export { useIndicatorSpatialContext } from './use-indicator-spatial-context';
export { useExternalIndicatorSignals } from './use-external-indicator-signals';
export type {
  ExternalIndicatorSignalController,
  UseExternalIndicatorSignalsOptions,
} from './use-external-indicator-signals';
export {
  INDICATOR_EXTERNAL_GATE_KEYS,
  INDICATOR_EXTERNAL_INVALIDATION_REASONS,
  deriveExternalGateSignalsFromReadonlyState,
  evaluateExternalIndicatorGate,
  mergeExternalGateSignals,
  normalizeExternalGateSignals,
  parseIndicatorExternalSignal,
  resolveExternalIndicatorSignal,
} from './external-indicator-signals';
export type {
  IndicatorExternalGateFlags,
  IndicatorExternalGateKey,
  IndicatorExternalGateSignals,
  IndicatorExternalInvalidationReason,
  IndicatorExternalSignal,
  IndicatorExternalSignalEffect,
} from './external-indicator-signals';
export {
  INDICATOR_COPY,
  INDICATOR_COPY_KEYS,
  INDICATOR_LOW_CONFIDENCE,
  INDICATOR_MAX_CANDIDATES,
  deriveIndicatorSessionKey,
  evaluateIndicatorGate,
  normalizeIndicatorCandidates,
  readIndicatorExpiresAt,
  readIndicatorTarget,
  resolveIndicatorCopy,
  resolveTargetIndicatorView,
} from './indicator-contract';
export type {
  IndicatorCandidate,
  IndicatorCopy,
  IndicatorCopyLookup,
  IndicatorGateDecision,
  IndicatorGateInput,
  IndicatorInvalidationReason,
  IndicatorOrigin,
  IndicatorViewInput,
  TargetIndicatorActionPayload,
  TargetIndicatorActions,
  TargetIndicatorController,
  TargetIndicatorView,
  UseTargetIndicatorOptions,
} from './indicator-contract';
export {
  projectIndicatorGeometry,
  resolveIndicatorLabelPlacement,
  resolveIndicatorPromptPlacement,
} from './indicator-geometry';
export type {
  IndicatorEdge,
  IndicatorGeometry,
  IndicatorLabelPlacement,
  IndicatorPromptPlacement,
  IndicatorRect,
} from './indicator-geometry';
