/** v6.14 M0 演出会话子域 barrel：意图 → 裁决 → 由会话调用 writer 执行（唯一写入口） */
export { performanceSession, sessionProblemEntries } from './performance-session';
export type { SessionSubmitResult } from './performance-session';
export { createPerformanceSessionRuntime } from './runtime/performance-session-runtime';
export type { PerformanceSessionRuntime, PerformanceSessionRuntimeOptions } from './runtime/performance-session-runtime';
export { createSessionWriterRegistry } from './session-writers';
export type { SessionWriterRegistry } from './session-writers';
export { castProblemsToIntents, cueToIntents } from './script-intents';
export type {
  AudioIntentPayload,
  BodyIntentPayload,
  CameraIntentPayload,
  FaceIntentPayload,
  SubtitleIntentPayload,
  RootMoveIntentPayload,
  PropIntentPayload,
  ScaleIntentPayload,
  SceneIntentPayload,
} from './script-intents';
export { usePerformanceSession } from './use-performance-session';
export { installStageDebug } from './stage-debug';
export type { StageDebugApi } from './stage-debug';
export { SessionPanel } from './session-panel';
export type {
  SessionPanelActor,
  SessionPanelProps,
  SessionPanelScale,
  SessionPanelScene,
} from './session-panel';
export { runSessionCleanup } from './session-cleanup';
export type { CleanupTrigger, SessionCleanupTargets } from './session-cleanup';
export type { SessionCleanupTrigger, SessionWriters } from './session-writers';
