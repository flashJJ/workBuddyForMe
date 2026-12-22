/** 桌宠漫游主管纯辅助（从 pet-roaming-supervisor.ts 外提，守 260 行预警） */
import {
  evaluatePetRoamingPause,
  remainingPetRoamingGraceMs,
  type PetRoamingConfig,
  type PetRoamingPauseReason,
  type PetRoamingResumeGateState,
} from '@wbfm/shared/pet';
import {
  ROAM_RETURNABLE_STATES,
  type PetRoamingSupervisorDeps,
  type PetRoamingSupervisorSnapshot,
} from './pet-roaming-contracts';

export function buildSupervisorSnapshot(input: {
  config: PetRoamingConfig;
  pausedByUser: boolean;
  rendererBlocked: boolean;
  gate: PetRoamingResumeGateState;
  host: PetRoamingSupervisorDeps['host'];
  signals: PetRoamingSupervisorDeps['signals'];
  isAvailable: () => boolean;
  isPaused: () => boolean;
  canReturnHome: () => boolean;
}): PetRoamingSupervisorSnapshot {
  const state = input.host.getRoamState();
  const decision = input.config.enabled && input.host.isOpen()
    ? evaluatePetRoamingPause(input.signals.read(), input.config.pausePolicy)
    : { paused: false, reasons: [] as PetRoamingPauseReason[] };
  const reasons: PetRoamingPauseReason[] = [];
  if (input.pausedByUser) reasons.push('manual');
  for (const reason of decision.reasons) if (!reasons.includes(reason)) reasons.push(reason);
  if (input.rendererBlocked && !reasons.includes('busy')) reasons.push('busy');
  return {
    config: { ...input.config },
    available: input.isAvailable(),
    paused: input.isPaused(),
    pausedByUser: input.pausedByUser,
    reasons,
    state,
    canReturnHome: input.canReturnHome(),
  };
}

export function isSupervisorPaused(input: {
  config: PetRoamingConfig;
  pausedByUser: boolean;
  rendererBlocked: boolean;
  gate: PetRoamingResumeGateState;
  host: PetRoamingSupervisorDeps['host'];
}): boolean {
  if (!input.config.enabled) return false;
  const state = input.host.getRoamState();
  return input.pausedByUser || input.rendererBlocked || state === 'paused' || input.gate.blocked;
}

export function canSupervisorReturnHome(
  config: PetRoamingConfig,
  host: PetRoamingSupervisorDeps['host'],
): boolean {
  return config.enabled && ROAM_RETURNABLE_STATES.has(host.getRoamState());
}

export function scheduleSupervisorGrace(params: {
  deps: PetRoamingSupervisorDeps;
  gate: PetRoamingResumeGateState;
  graceMs: number;
  now: number;
  existing: ReturnType<typeof setTimeout> | null;
  delayMs?: number;
  onFire: () => void;
}): ReturnType<typeof setTimeout> {
  if (params.existing !== null) return params.existing;
  const remaining = params.delayMs ?? remainingPetRoamingGraceMs(params.gate, params.now, params.graceMs);
  const delay = Math.max(1, remaining);
  const setter = params.deps.setTimeout ?? setTimeout;
  const timer = setter(() => { params.onFire(); }, delay);
  params.deps.log?.(`grace scheduled in ${delay}ms`);
  return timer;
}

export function clearSupervisorTimer(
  deps: PetRoamingSupervisorDeps,
  timer: ReturnType<typeof setTimeout> | null,
): null {
  if (timer === null) return null;
  const clearer = deps.clearTimeout ?? clearTimeout;
  clearer(timer);
  return null;
}

export function attachSupervisorSignals(
  deps: PetRoamingSupervisorDeps,
  onSignal: () => void,
): () => void {
  deps.signals.refresh();
  return deps.signals.subscribe(onSignal);
}
