/** 桌宠在场子域（v5.6）：活动采样、四态引擎、隐私/舒适运行时与首启标记。 */
export { PET_ACTIVITY_MAX_RATE, PET_ACTIVITY_POLL_MS, PetActivitySampler } from './activity';
export {
  PRESENCE_ACTIVE_WINDOW_MS,
  PRESENCE_AWAY_AFTER_MS,
  PRESENCE_ENTER_DEBOUNCE_MS,
  PRESENCE_EXIT_DEBOUNCE_MS,
  PRESENCE_IDLE_AFTER_MS,
  PRESENCE_SAMPLE_HZ,
  PRESENCE_THRESHOLDS,
  PetPresenceEngine,
  rawPresenceState,
} from './engine';
export { PetRuntime } from './runtime';
export type { PetRuntimeDeps } from './runtime';
export {
  loadPetFirstRun,
  markPetFirstInteraction,
  markPetFirstRunClosedByUser,
  markPetFirstRunOpened,
  shouldOpenPetOnFirstRun,
} from './first-run';
export type { PetFirstRunState } from './first-run';
