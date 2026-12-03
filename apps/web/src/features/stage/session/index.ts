/** v6.13 M2 演出会话子域 barrel：意图 → 裁决 → 由会话调用 writer 执行 */
export { performanceSession, sessionProblemEntries } from './performance-session';
export type { SessionSubmitResult } from './performance-session';
export { cueToIntents } from './script-intents';
export type {
  AudioIntentPayload,
  BodyIntentPayload,
  CameraIntentPayload,
  PropIntentPayload,
  ScaleIntentPayload,
  SceneIntentPayload,
} from './script-intents';
export { usePerformanceSession } from './use-performance-session';
export { LEGACY_DIRECT_WRITE } from './legacy-write';
export { runSessionCleanup } from './session-cleanup';
export type { CleanupTrigger, SessionCleanupTargets } from './session-cleanup';
export type { SessionCleanupTrigger, SessionWriters } from './session-writers';
