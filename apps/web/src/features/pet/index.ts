/** @域入口 pet：v2.16 公开入口（桌宠页面渲染）；跨域能力走 `pet/bridge` */
export { PetStage } from './pet-stage';
export { PetObsStage } from './obs/pet-obs-stage';
/** v7.67 M2：桌宠观察运行时渲染层武装 hook */
export {
  buildObservationArmSettings,
  useObservationRuntime,
} from './observation/use-observation-runtime';
/** v7.9 Task 5：approach 注意力接线生产 API（纯适配 + React hook + 选择器） */
export {
  adaptApproachSnapshotToAttentionTarget,
  readApproachAttentionDisplay,
} from './stage/approach/approach-attention';
export type { ApproachAttentionDisplay, ApproachAttentionOptions, ApproachAttentionSource } from './stage/approach/approach-attention';
export { usePetApproachAttention } from './stage/approach/use-pet-approach-attention';
export type {
  PetApproachAttention,
  PetApproachAttentionRequest,
  UsePetApproachAttentionOptions,
} from './stage/approach/use-pet-approach-attention';
export { selectPetStageAttentionTarget } from './stage/approach/pet-stage-attention';
export type { PetStageAttentionSources } from './stage/approach/pet-stage-attention';
/** v7.9 Task 6：非拦截目标指示/歧义确认/生命周期生产 API */
export { TargetHighlightLayer, TargetConfirmPrompt, useTargetIndicator } from './stage/indicator';
export {
  evaluateIndicatorGate, resolveIndicatorCopy, resolveTargetIndicatorView,
} from './stage/indicator';
export type {
  IndicatorCandidate,
  IndicatorGateInput,
  IndicatorInvalidationReason,
  IndicatorOrigin,
  TargetIndicatorActions,
  TargetIndicatorController,
  TargetIndicatorView,
  UseTargetIndicatorOptions,
} from './stage/indicator';
