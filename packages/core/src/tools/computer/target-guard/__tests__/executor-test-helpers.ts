import { evaluateActionTargetGuard } from '../action-target-guard';
import {
  NOW,
  displaysSnapshot,
  makeBrowserObserved,
  makeBrowserTarget,
  makeObserved,
  makeTarget,
} from './target-guard-fixtures';

export function makeGuard() {
  const guard = evaluateActionTargetGuard({
    targetId: 'target-1',
    observationGeneration: 2,
    registeredTarget: makeTarget(),
    observed: makeObserved(),
    displays: displaysSnapshot,
    toolName: 'mouse_click',
    now: NOW,
  });
  if (!guard.ok) throw new Error(`guard failed: ${guard.reasonCode}`);
  return guard;
}

export function browserGuard() {
  const guard = evaluateActionTargetGuard({
    targetId: 'target-b',
    observationGeneration: 2,
    registeredTarget: makeBrowserTarget(),
    observed: makeBrowserObserved(),
    displays: displaysSnapshot,
    toolName: 'browser_click',
    now: NOW,
  });
  if (!guard.ok) throw new Error(`browser guard failed: ${guard.reasonCode}`);
  return guard;
}
