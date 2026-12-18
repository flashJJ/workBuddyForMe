/** @域入口 pet：v2.16 公开入口（桌宠页面渲染）；跨域能力走 `pet/bridge` */
export { PetStage } from './pet-stage';
export { PetObsStage } from './obs/pet-obs-stage';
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
