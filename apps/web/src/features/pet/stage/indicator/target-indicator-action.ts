/** 指示器动作载荷与 Promise 代际守卫（批次 20 从 use-target-indicator.ts 外提，守 260 行预警） */
import type {
  TargetIndicatorActionPayload,
  TargetIndicatorView,
} from './indicator-contract';

export interface IndicatorActionRefs {
  mountedRef: { current: boolean };
  actionEpochRef: { current: number };
  stateRef: {
    current: {
      sessionKey: string | null;
      generation: number;
      view: TargetIndicatorView | null;
      selectedCandidateId: string | null;
    };
  };
}

export function buildIndicatorPayload(
  currentView: TargetIndicatorView,
  candidateId: string | null,
): TargetIndicatorActionPayload {
    const selected = candidateId
      ? currentView.candidates.find((candidate) => candidate.candidateId === candidateId) ?? null
      : null;
    return {
      sessionKey: currentView.sessionKey,
      generation: currentView.generation,
      targetId: selected ? selected.target.targetId : currentView.targetId,
      observationGeneration: selected
        ? selected.target.observationGeneration
        : currentView.observationGeneration,
      candidateId: selected ? selected.candidateId : null,
    };
}

export function runIndicatorAction(
  refs: IndicatorActionRefs,
  action: ((payload: TargetIndicatorActionPayload) => void | PromiseLike<unknown>) | undefined,
  payload: TargetIndicatorActionPayload,
  onResolved: () => void,
  requireActiveView: boolean,
): void {
  const epoch = refs.actionEpochRef.current;
  const settle = () => {
    if (!refs.mountedRef.current || epoch !== refs.actionEpochRef.current) return;
    const current = refs.stateRef.current;
    if (current.sessionKey !== payload.sessionKey || current.generation !== payload.generation) return;
    if (requireActiveView && current.view === null) return;
    onResolved();
  };
  if (!action) {
    settle();
    return;
  }
  let result: void | PromiseLike<unknown>;
  try {
    result = action(payload);
  } catch {
    return;
  }
  if (!result || typeof (result as PromiseLike<unknown>).then !== 'function') {
    settle();
    return;
  }
  void Promise.resolve(result).then(settle, () => undefined);
}
