/** @域 barrel avatar：v2.16 公开入口（纯 re-export，按需导出轻量能力） */
export { AvatarCanvasRouter } from './ui/avatar-canvas-router';
export { useHeadTouch, type TouchControllerLike } from './ui/use-head-touch';
export { useAvatarChibi } from './ui/use-avatar-chibi';
export { AVATAR_MODEL_LIST, getAvatarModel } from './ui/avatar-models';
export {
  DEFAULT_EXPRESSION,
  latestExpression,
  type ExpressionTag,
} from './expression/expression-parser';
export { useEmotionState } from './expression/use-emotion-expression';
export { pulseReunionSignal } from './reunion/reunion-storage';
export { ReunionSignalHost } from './reunion/use-reunion-foreground-signal';
export { useReunionGreeting } from './reunion/use-reunion-greeting';
export {
  FRAME_INTERVAL_BY_MODE,
  frameRateForMode,
  shouldRenderFrame,
  type FrameMode,
} from './performance/frame-governor';
export type { AvatarScreenRect } from './performance/screen-rect';
export type { ScreenDirection } from './performance/attention/director';
export type { Live2dController } from './live2d/live2d-controller';
export { Live2dMicrodynamics } from './live2d/live2d-microdynamics';
export { loadCubismCore } from './live2d/live2d-core';
export type { VrmControllerLike } from './vrm/vrm-controller';
export {
  mapWindowAnchorToEdgePose,
  type WindowEdgeContactPose,
  type WindowEdgeSeatPose,
} from './animation/seating/window-edge';
export type { VrmOutfitId } from './vrm/session/vrm-outfit';
export {
  PET_SCRIPT_ENABLED,
  useScriptDirector,
  type ScriptControllerHandle,
  type ScriptCueContext,
  type ScriptDirectorHandle,
} from './script/use-script-director';
export { ScriptDirector, type CueLogEntry, type CueSink } from './script/director';
export {
  CueDeliveryLog,
  summarizeCueDecisions,
  type CueDecisionLike,
  type CueDeliveryStatus,
  type CueDeliveryTrace,
} from './script/intent/cue-delivery';
export type { CancelReason } from './script/sink/contracts';
export { SHOW_TEMPLATE_SAMPLES } from './script/scenes/templates';
export { useGeneratedScripts, type GeneratedScriptsState } from './script/generation/client';
export { useSceneContent } from './script/content/use-scene-content';
export { usePropContent, GUEST_MODELS } from './vrm/props/use-prop-content';
export { getContentVersion } from './content-version';
export { PROPS, PROP_PAIRS } from './vrm/props/prop-manifest';
export type { PropRegistry } from './vrm/props/prop-manifest';
export { sceneSetIdForBehavior, scenePlacements } from './vrm/props/scene/scene-sets';
export { resolveSceneGuests } from './vrm/props/scene/guest-cards';
export type { StagePropPlacement } from './vrm/props/prop-asset';
export type { TriggerDecisionExtras } from './script/utility';
export {
  usePetProactivePlayback,
  useProactivePlayback,
  type ProactivePlaybackHandle,
  type UsePetProactivePlaybackOptions,
  type UseProactivePlaybackOptions,
} from './script/generation/client';
export { parseScriptMotionReference } from './motion/directive/motion-reference';
export { MotionPreviewOverlay } from './animation/devtools/preview-panel';
export { MotionContentMenu, type MotionContentSelection, type MotionContentKind } from './animation/content/motion-content-menu';
export { ScriptDebugPanel } from './script/devtools/script-debug-panel';
export {
  SCRIPT_PRIMITIVES,
  createScriptPrimitives,
  createScriptPrimitiveSets,
  type ScriptPrimitiveCatalog,
} from './script/validation/registry';
export {
  frameConflicts,
  recordFrameConflict,
  resetFrameConflicts,
  type FrameConflictEntry,
} from './animation/frame/conflicts';
export { installPetScriptDebug, registerPetSessionSnapshot } from './script/debug';
