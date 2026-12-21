/**
 * v7.8 Task 6：漫游主管契约（类型与状态集合；从 supervisor 抽出控制单文件规模）。
 */
import type { PetRoamingConfig, PetRoamingPauseReason } from '@wbfm/shared/pet';
import type { RoamState } from '../motion/pet-roaming';
import type { PetRoamingSignalSource } from './pet-roaming-signals';

export interface PetRoamingHost {
  isOpen(): boolean;
  getRoamState(): RoamState;
  /** v7.13：最近一次停步原因（用于自然归位后进入休息冷却） */
  getRoamStopReason?(): string | null;
  canStartRoam?(): boolean;
  /** v7.9 Task 6：approach 内部移动占用时，漫游关闭的 sync 不得按 disabled 误停该移动。 */
  isApproachMovementActive?(): boolean;
  startRoam(): boolean;
  pauseRoam(reason: string): boolean;
  resumeRoam(): boolean;
  stopRoam(reason: string): void;
  returnRoamHome(): boolean;
  cancelDirective?(): void;
}

export interface PetRoamingSupervisorDeps {
  host: PetRoamingHost;
  signals: PetRoamingSignalSource;
  graceMs?: number;
  now?: () => number;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  log?: (message: string) => void;
}

export interface PetRoamingSupervisorSnapshot {
  config: PetRoamingConfig;
  available: boolean;
  paused: boolean;
  pausedByUser: boolean;
  reasons: PetRoamingPauseReason[];
  state: RoamState;
  canReturnHome: boolean;
}

export const ROAM_ACTIVE_STATES = new Set<RoamState>(['moving', 'dwelling', 'paused', 'returning']);
export const ROAM_PAUSABLE_STATES = new Set<RoamState>(['moving', 'dwelling']);
export const ROAM_RETURNABLE_STATES = new Set<RoamState>(['moving', 'dwelling', 'paused']);
